const ITERATIONS = 310_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const source = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy.buffer;
};

export interface WrappedVaultKey {
  salt: string;
  iv: string;
  ciphertext: string;
  iterations: 310000;
}

export interface VaultKeyMaterial {
  key: CryptoKey;
  recoveryKey: string;
  passwordWrap: WrappedVaultKey;
  recoveryWrap: WrappedVaultKey;
}

export interface RecoveryKeyMaterial {
  recoveryKey: string;
  recoveryWrap: WrappedVaultKey;
}

const encode = (bytes: Uint8Array) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

const decode = (value: string) => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
};

const random = (bytes: number) => {
  const value = new Uint8Array(new ArrayBuffer(bytes));
  crypto.getRandomValues(value);
  return value;
};
const aad = (userId: string, purpose: string) => encoder.encode(`mywallet-vault:v1:${userId}:${purpose}`);

async function deriveWrappingKey(secret: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', source(encoder.encode(secret)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: source(salt), iterations: ITERATIONS },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function wrapKey(rawKey: Uint8Array, secret: string, userId: string, purpose: string): Promise<WrappedVaultKey> {
  const salt = random(16);
  const iv = random(12);
  const wrappingKey = await deriveWrappingKey(secret, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: source(iv), additionalData: source(aad(userId, purpose)) }, wrappingKey, source(rawKey));
  return { salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)), iterations: ITERATIONS };
}

async function unwrapKey(wrapped: WrappedVaultKey, secret: string, userId: string, purpose: string): Promise<CryptoKey> {
  if (wrapped.iterations !== ITERATIONS) throw new Error('Unsupported vault key format');
  const wrappingKey = await deriveWrappingKey(secret, decode(wrapped.salt));
  const rawKey = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: source(decode(wrapped.iv)), additionalData: source(aad(userId, purpose)) },
    wrappingKey,
    source(decode(wrapped.ciphertext)),
  );
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

export async function createVaultKeyMaterial(password: string, userId: string): Promise<VaultKeyMaterial> {
  const rawKey = random(32);
  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  const recoveryKey = encode(random(32));
  const [passwordWrap, recoveryWrap] = await Promise.all([
    wrapKey(rawKey, password, userId, 'password-wrap'),
    wrapKey(rawKey, recoveryKey, userId, 'recovery-wrap'),
  ]);
  rawKey.fill(0);
  return { key, recoveryKey, passwordWrap, recoveryWrap };
}

export async function createRecoveryKeyMaterial(key: CryptoKey, userId: string): Promise<RecoveryKeyMaterial> {
  const rawKey = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  const recoveryKey = encode(random(32));
  try {
    return { recoveryKey, recoveryWrap: await wrapKey(rawKey, recoveryKey, userId, 'recovery-wrap') };
  } finally {
    rawKey.fill(0);
  }
}

export const unlockWithPassword = (wrapped: WrappedVaultKey, password: string, userId: string) =>
  unwrapKey(wrapped, password, userId, 'password-wrap');

export const unlockWithRecoveryKey = (wrapped: WrappedVaultKey, recoveryKey: string, userId: string) =>
  unwrapKey(wrapped, recoveryKey.trim(), userId, 'recovery-wrap');

export const rewrapForPassword = (key: CryptoKey, password: string, userId: string) =>
  crypto.subtle.exportKey('raw', key).then(async (raw) => {
    const bytes = new Uint8Array(raw);
    try { return await wrapKey(bytes, password, userId, 'password-wrap'); } finally { bytes.fill(0); }
  });

export async function encryptVaultPayload(plaintext: string, key: CryptoKey, userId: string): Promise<string> {
  const iv = random(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: source(iv), additionalData: source(aad(userId, 'vault-payload')) },
    key,
    source(encoder.encode(plaintext)),
  );
  return `v1.${encode(iv)}.${encode(new Uint8Array(ciphertext))}`;
}

export async function decryptVaultPayload(envelope: string, key: CryptoKey, userId: string): Promise<string> {
  const [version, iv, ciphertext] = envelope.split('.');
  if (version !== 'v1' || !iv || !ciphertext) throw new Error('Invalid encrypted vault');
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: source(decode(iv)), additionalData: source(aad(userId, 'vault-payload')) },
    key,
    source(decode(ciphertext)),
  );
  return decoder.decode(plaintext);
}
