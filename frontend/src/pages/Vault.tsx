import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Badge, Button, Card, ErrorBox, Field, Input, Textarea } from '@/components/ui/primitives';
import { api, apiUrl, get, post } from '@/lib/api';
import {
  createRecoveryKeyMaterial, createVaultKeyMaterial, decryptVaultPayload, encryptVaultPayload, rewrapForPassword,
  unlockWithPassword, unlockWithRecoveryKey, type WrappedVaultKey,
} from '@/lib/vaultCrypto';
import { useAuth } from '@/store/auth';
import { useGet } from '@/components/ui/hooks';

type VaultStatus = {
  enabled: boolean;
  schemaVersion?: number;
  revision?: number;
  encryptedPayload?: string;
  passwordWrap?: WrappedVaultKey;
  recoveryWrap?: WrappedVaultKey;
  name?: string | null;
  phone?: string | null;
  email?: string;
};

function bytesToBase64(bytes: ArrayBuffer): string {
  const data = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function exportWithAttachments() {
  const exported: any = await get('/profile/export');
  const attachments = await Promise.all((exported.attachments ?? []).map(async (item: any) => {
    const response = await fetch(apiUrl(`/attachments/${encodeURIComponent(item.id ?? item._id)}`), { credentials: 'include' });
    if (!response.ok) throw new Error(`Could not download an attachment for migration (${response.status}).`);
    const bytes = await response.arrayBuffer();
    return { ...item, contentBase64: bytesToBase64(bytes) };
  }));
  return { ...exported, attachments };
}

export function VaultPage() {
  const { me, load } = useAuth();
  const logout = useAuth((state) => state.logout);
  const navigate = useNavigate();
  const client = useQueryClient();
  const { data, isLoading, error } = useGet<VaultStatus>(['vault'], '/vault');
  const [password, setPassword] = useState('');
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [plainText, setPlainText] = useState('');
  const [vaultKey, setVaultKey] = useState<CryptoKey | null>(null);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [savedRecoveryKey, setSavedRecoveryKey] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const run = async (action: () => Promise<void>) => {
    setErr(null);
    setBusy(true);
    try { await action(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  useEffect(() => {
    if (data) { setName(data.name ?? ''); setPhone(data.phone ?? ''); }
  }, [data?.name, data?.phone]);

  const initialize = () => run(async () => {
    if (!me?.id) throw new Error('Your account is not ready yet.');
    await post('/auth/verify-password', { password });
    const exported = await exportWithAttachments();
    const serialized = JSON.stringify(exported, null, 2);
    if (new TextEncoder().encode(serialized).byteLength > 11_700_000) throw new Error('Your export is too large for this vault version. No data was changed; export it separately and contact support for migration assistance.');
    const material = await createVaultKeyMaterial(password, me.id);
    const encryptedPayload = await encryptVaultPayload(serialized, material.key, me.id);
    try {
      await post('/vault/initialize', {
        schemaVersion: 1,
        encryptedPayload,
        passwordWrap: material.passwordWrap,
        recoveryWrap: material.recoveryWrap,
      });
    } catch (e) {
      await load();
      await client.invalidateQueries({ queryKey: ['vault'] });
      throw e;
    }
    setVaultKey(material.key);
    setPlainText(serialized);
    setRecoveryKey(material.recoveryKey);
    setSavedRecoveryKey(false);
    setPassword('');
    await load();
    await client.invalidateQueries({ queryKey: ['vault'] });
    await client.clear();
  });

  const unlock = (useRecovery: boolean) => run(async () => {
    if (!me?.id || !data?.passwordWrap || !data.recoveryWrap || !data.encryptedPayload) throw new Error('Vault data is unavailable.');
    const key = useRecovery
      ? await unlockWithRecoveryKey(data.recoveryWrap, recoveryKeyInput, me.id)
      : await unlockWithPassword(data.passwordWrap, password, me.id);
    const decrypted = await decryptVaultPayload(data.encryptedPayload, key, me.id);
    JSON.parse(decrypted);
    setVaultKey(key);
    setPlainText(decrypted);
    setPassword('');
    setRecoveryKeyInput('');
  });

  const save = () => run(async () => {
    if (!me?.id || !vaultKey || !data?.revision) throw new Error('Unlock the vault before saving.');
    JSON.parse(plainText);
    const encryptedPayload = await encryptVaultPayload(plainText, vaultKey, me.id);
    await api('PUT', '/vault/data', { expectedRevision: data.revision, encryptedPayload });
    await client.invalidateQueries({ queryKey: ['vault'] });
  });

  const setVaultPassword = () => run(async () => {
    if (!me?.id || !vaultKey || !data?.revision || !data.recoveryWrap) throw new Error('Unlock the vault first.');
    await post('/auth/verify-password', { password: newPassword });
    const passwordWrap = await rewrapForPassword(vaultKey, newPassword, me.id);
    await api('PUT', '/vault/keys', { expectedRevision: data.revision, passwordWrap, recoveryWrap: data.recoveryWrap });
    setNewPassword('');
    await client.invalidateQueries({ queryKey: ['vault'] });
  });

  const rotateRecoveryKey = () => run(async () => {
    if (!me?.id || !vaultKey || !data?.revision || !data.passwordWrap) throw new Error('Unlock the vault first.');
    const material = await createRecoveryKeyMaterial(vaultKey, me.id);
    await api('PUT', '/vault/keys', {
      expectedRevision: data.revision,
      passwordWrap: data.passwordWrap,
      recoveryWrap: material.recoveryWrap,
    });
    setRecoveryKey(material.recoveryKey);
    setSavedRecoveryKey(false);
    await client.invalidateQueries({ queryKey: ['vault'] });
  });

  const downloadEncryptedBackup = () => {
    if (!data?.enabled || !data.encryptedPayload || !data.passwordWrap || !data.recoveryWrap) return;
    const blob = new Blob([JSON.stringify({
      format: 'mywallet-encrypted-vault/1',
      schemaVersion: data.schemaVersion,
      encryptedPayload: data.encryptedPayload,
      passwordWrap: data.passwordWrap,
      recoveryWrap: data.recoveryWrap,
    }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'mywallet-encrypted-vault.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const restoreEncryptedBackup = (file?: File) => run(async () => {
    if (!file) return;
    if (!me?.id || file.size > 16_000_000) throw new Error('Choose a vault backup smaller than 16 MB.');
    await post('/auth/verify-password', { password });
    const backup = JSON.parse(await file.text());
    if (backup.format !== 'mywallet-encrypted-vault/1') throw new Error('This is not a MyWallet encrypted vault backup.');
    let key: CryptoKey;
    try {
      key = await unlockWithPassword(backup.passwordWrap, password, me.id);
    } catch (e) {
      if (!recoveryKeyInput) throw e;
      key = await unlockWithRecoveryKey(backup.recoveryWrap, recoveryKeyInput, me.id);
    }
    JSON.parse(await decryptVaultPayload(backup.encryptedPayload, key, me.id));
    await post('/vault/restore', {
      schemaVersion: backup.schemaVersion,
      encryptedPayload: backup.encryptedPayload,
      passwordWrap: backup.passwordWrap,
      recoveryWrap: backup.recoveryWrap,
    });
    setPassword('');
    setRecoveryKeyInput('');
    await load();
    await client.clear();
  });

  const lockVault = () => {
    setVaultKey(null);
    setPlainText('');
    setPassword('');
    setRecoveryKeyInput('');
    setNewPassword('');
  };

  const saveIdentity = () => run(async () => {
    await api('PATCH', '/vault/identity', { name: name.trim() || null, phone: phone.trim() || null });
    await load();
    await client.invalidateQueries({ queryKey: ['vault'] });
  });

  const retryCleanup = () => run(async () => {
    await post('/vault/cleanup');
  });

  const pageClass = 'mx-auto w-full max-w-6xl space-y-4 px-4 py-6 sm:px-6';
  if (isLoading) return <div className={`${pageClass} text-sm text-muted-foreground`}>Loading private vault…</div>;
  if (error) return <div className={pageClass}><ErrorBox error={error} /></div>;

  return (
    <div className={pageClass}>
      <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Private vault</h1>
      <Card className="space-y-3 p-5">
        <div className="flex items-center gap-2"><h2 className="font-semibold">End-to-end encryption</h2><Badge tone={data?.enabled ? 'good' : 'neutral'}>{data?.enabled ? 'Enabled' : 'Not enabled'}</Badge></div>
        <p className="text-sm text-muted-foreground">
          Your browser encrypts vault content before upload. The server stores ciphertext and password/recovery-wrapped keys; it cannot decrypt your vault. Name, phone, and email remain available for account support.
        </p>
        <p className="text-sm text-expense">
          Enabling vault mode is optional. Before migration, existing records remain server-readable and the app’s normal finance features continue to work. Migration removes active legacy records and their attachment files. Historical database backups may retain old plaintext until your hosting provider’s backup-retention period expires. After migration, dashboards, reports, search, reminders, and other server-side finance features are unavailable in vault mode. Keep an independent backup of your recovery key. A password reset alone cannot recover your vault.
        </p>
        <p className="text-xs text-muted-foreground">
          This web app is delivered by its operator. Encryption protects stored data from database/backend access, but a maliciously modified web client could capture data after you unlock it. Do not treat this as protection from a compromised device or malicious deployment.
        </p>
        <Link to="/settings/security"><Button size="sm" variant="outline">Security settings</Button></Link>
        {data?.enabled && <p className="text-xs text-muted-foreground">Vault revision {data.revision}. Only the encrypted payload and wrapped keys are sent to the server.</p>}
      </Card>

      <Card className="space-y-3 p-5">
        <h2 className="text-sm font-semibold text-muted-foreground">Account identity (readable by support)</h2>
        <Field label="Name"><Input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone number" hint="Optional"><Input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        {data?.email && <p className="text-sm text-muted-foreground">Email: {data.email}</p>}
        <Button size="sm" variant="outline" loading={busy} onClick={() => void saveIdentity()}>Save identity</Button>
      </Card>

      {err ? <ErrorBox error={err} /> : null}

      {!data?.enabled ? (
        <Card className="space-y-4 p-5">
          <h2 className="text-sm font-semibold text-muted-foreground">Migrate and protect existing data</h2>
          <p className="text-sm text-muted-foreground">This encrypts your existing JSON export and receipt files in this browser, stores the encrypted copy, then deletes the server-readable records. Confirm your current account password to proceed.</p>
          <Field label="Current account password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Button loading={busy} disabled={!password} onClick={() => void initialize()}>Encrypt and migrate data</Button>
          <div className="space-y-2 border-t pt-4">
            <h3 className="text-sm font-semibold">Restore an encrypted backup</h3>
            <p className="text-xs text-muted-foreground">Backups can only be restored to the same account because the vault key is bound to your account ID.</p>
            <Input type="file" accept="application/json,.json" aria-label="Encrypted vault backup file" onChange={(e) => void restoreEncryptedBackup(e.target.files?.[0])} />
          </div>
        </Card>
      ) : recoveryKey && !savedRecoveryKey ? (
        <Card className="space-y-3 border-expense/40 p-5">
          <h2 className="font-semibold">Save your recovery key now</h2>
          <p className="text-sm text-expense">This key is shown once and is not stored by the server. Keep it somewhere private and separate from your device.</p>
          <code className="block break-all rounded bg-muted p-3 text-sm">{recoveryKey}</code>
          <Button onClick={() => { setSavedRecoveryKey(true); setRecoveryKey(''); }}>I saved my recovery key</Button>
        </Card>
      ) : !vaultKey ? (
        <Card className="space-y-4 p-5">
          <h2 className="font-semibold">Unlock your vault</h2>
          <form onSubmit={(e) => { e.preventDefault(); void unlock(false); }} className="space-y-3">
            <Field label="Account password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <Button type="submit" loading={busy} disabled={!password}>Unlock</Button>
          </form>
          <form onSubmit={(e) => { e.preventDefault(); void unlock(true); }} className="space-y-3 border-t pt-3">
            <Field label="Recovery key"><Input autoComplete="off" value={recoveryKeyInput} onChange={(e) => setRecoveryKeyInput(e.target.value)} /></Field>
            <Button type="submit" variant="outline" loading={busy} disabled={!recoveryKeyInput}>Unlock with recovery key</Button>
          </form>
        </Card>
      ) : (
        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between"><h2 className="font-semibold">Decrypted on this device</h2><Button size="sm" variant="outline" onClick={lockVault}>Lock</Button></div>
          <p className="text-sm text-muted-foreground">This is your encrypted backup. Keep the JSON format valid when editing, then save to encrypt it again.</p>
          <Button size="sm" variant="outline" loading={busy} onClick={() => void retryCleanup()}>Retry legacy cache/file cleanup</Button>
          <Button size="sm" variant="outline" onClick={downloadEncryptedBackup}>Download encrypted backup</Button>
          <Textarea rows={18} spellCheck={false} value={plainText} onChange={(e) => setPlainText(e.target.value)} aria-label="Decrypted vault data" />
          <Button loading={busy} onClick={() => void save()}>Encrypt and save</Button>
          <div className="space-y-2 border-t pt-4">
            <h3 className="text-sm font-semibold">Recovery key</h3>
            <p className="text-xs text-muted-foreground">If you did not save the key during setup, or want to replace it, generate a new one. The old key stops working after it is saved.</p>
            <Button size="sm" variant="outline" loading={busy} onClick={() => void rotateRecoveryKey()}>Generate a new recovery key</Button>
          </div>
          <div className="space-y-3 border-t pt-4">
            <h3 className="text-sm font-semibold">Re-wrap vault key for current account password</h3>
            <p className="text-xs text-muted-foreground">Use this after changing/resetting your account password while the vault is unlocked or after recovering it.</p>
            <Field label="Current account password"><Input type="password" autoComplete="current-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></Field>
            <Button size="sm" variant="outline" loading={busy} disabled={!newPassword} onClick={() => void setVaultPassword()}>Update password wrap</Button>
          </div>
        </Card>
      )}
      <div className="flex justify-end"><Button variant="ghost" onClick={() => void logout().then(() => navigate('/login'))}>Sign out</Button></div>
    </div>
  );
}
