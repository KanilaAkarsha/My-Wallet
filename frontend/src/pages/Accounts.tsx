import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { z } from 'zod';
import { useGet, useSend } from '@/components/ui/hooks';
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Money, MoneyInput, PageHeader, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { fmtDate } from '@/lib/utils';
import { TxRow } from './Transactions';

const ACCOUNT_TYPES = {
  everyday: [
    ['cash', 'Cash in hand'],
    ['bank', 'Bank account'],
    ['savings', 'Savings account'],
    ['current', 'Current account'],
    ['ewallet', 'E-wallet'],
    ['credit_card', 'Credit card'],
  ],
  investments: [
    ['investment', 'Other investment'],
    ['brokerage', 'Brokerage / stocks'],
    ['fixed_deposit', 'Fixed deposit'],
    ['retirement', 'Retirement fund'],
    ['crypto', 'Cryptocurrency'],
    ['real_estate', 'Real estate'],
  ],
  other: [['other', 'Other account']],
} as const;
const typeLabel = (type: string) => Object.values(ACCOUNT_TYPES).flat().find(([value]) => value === type)?.[1] ?? type;
const accountFields = z.object({
  name: z.string().trim().min(1, 'Name required').max(80),
  type: z.enum(['cash', 'bank', 'savings', 'current', 'ewallet', 'credit_card', 'investment', 'brokerage', 'fixed_deposit', 'retirement', 'crypto', 'real_estate', 'other']),
  notes: z.string().trim().max(500).optional(),
  creditLimit: z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Enter a positive amount').or(z.literal('')).optional(),
  annualInterestRate: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/, 'Enter a rate from 0 to 100').optional(),
  interestEffectiveAt: z.string().optional(),
});
const validateCreditLimit = (v: z.infer<typeof accountFields>, ctx: z.RefinementCtx) => {
  if (v.type === 'credit_card' && (!v.creditLimit || Number(v.creditLimit) <= 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['creditLimit'], message: 'Enter a credit limit greater than zero' });
  }
};
const detailsSchema = accountFields.superRefine(validateCreditLimit);
const schema = accountFields.extend({ openingBalance: z.string().regex(/^-?\d{1,15}(\.\d{1,2})?$/, 'e.g. 5000 or 5000.50') }).superRefine(validateCreditLimit);

export function AccountsPage() {
  const { data, isLoading, error, refetch } = useGet<{ accounts: any[]; totals: any[]; cardBills: any[] }>(['accounts'], '/accounts');
  const [open, setOpen] = useState(false);
  const f = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { type: 'bank', openingBalance: '0', creditLimit: '', annualInterestRate: '0' } });
  const create = useSend('POST', '/accounts', { onSuccess: () => { setOpen(false); f.reset(); } });
  const accounts = data?.accounts ?? [];
  const closeForm = () => { setOpen(false); create.reset(); f.reset(); };
  return (
    <div>
      <PageHeader title="Accounts" sub="Balances are computed from your transaction history." action={<Button type="button" aria-expanded={open} aria-controls="account-create-form" onClick={() => setOpen((value) => !value)}>{open ? 'Close form' : 'Add account'}</Button>} />
      {open && <Card id="account-create-form" className="mb-4 space-y-4 p-5">
        <h2 className="font-semibold">Add account</h2>
        <form onSubmit={f.handleSubmit(({ creditLimit, openingBalance, annualInterestRate, interestEffectiveAt, ...v }) => create.mutate({ ...v, ...(v.type === 'credit_card' ? { creditLimit } : { openingBalance }), annualInterestRate: Number(annualInterestRate || 0), ...(interestEffectiveAt ? { interestEffectiveAt: new Date(`${interestEffectiveAt}T00:00:00`).toISOString() } : {}) } as any))} className="space-y-4" noValidate>
          <Field label="Name" error={f.formState.errors.name?.message}><Input {...f.register('name')} placeholder="e.g. Commercial Bank" /></Field>
          <Field label="Type" error={f.formState.errors.type?.message}><Select defaultValue="bank" {...f.register('type')}>
            <optgroup label="Everyday accounts">{ACCOUNT_TYPES.everyday.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</optgroup>
            <optgroup label="Investments">{ACCOUNT_TYPES.investments.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</optgroup>
            <optgroup label="Other">{ACCOUNT_TYPES.other.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</optgroup>
          </Select></Field>
          {f.watch('type') === 'credit_card' && <Field label="Credit limit" error={f.formState.errors.creditLimit?.message}><Controller control={f.control} name="creditLimit" render={({ field }) => <MoneyInput {...field} />} /></Field>}
          {f.watch('type') !== 'credit_card' && <Field label="Opening balance" hint="Your balance today. History you add later is included on top." error={f.formState.errors.openingBalance?.message}><Controller control={f.control} name="openingBalance" render={({ field }) => <MoneyInput {...field} />} /></Field>}
          {['bank', 'savings', 'current', 'fixed_deposit'].includes(f.watch('type')) && <div className="grid gap-3 sm:grid-cols-2"><Field label="Annual interest rate (%)" hint="Use the rate your bank gives for this account." error={f.formState.errors.annualInterestRate?.message}><Input type="number" min="0" max="100" step="0.01" {...f.register('annualInterestRate')} /></Field><Field label="Rate effective from"><Input type="date" {...f.register('interestEffectiveAt')} /></Field></div>}
          <Field label="Description (optional)" hint="A short note to help you identify this account." error={f.formState.errors.notes?.message}><Textarea rows={2} {...f.register('notes')} /></Field>
          {create.error && <ErrorBox error={create.error} />}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={create.isPending}>Create account</Button>
            <Button type="button" variant="outline" onClick={closeForm} disabled={create.isPending}>Cancel</Button>
          </div>
        </form>
      </Card>}
      {error ? <ErrorBox error={error} retry={() => void refetch()} /> : isLoading ? <Skeleton className="h-40" /> : accounts.length === 0 ? <Card><Empty title="No accounts yet" hint="Add cash, a bank account or an e-wallet." /></Card> : (
        <>
          <div className="mb-4 grid items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3">{data?.totals.map((t) => <Card key={`total-${t.currency}`} className="flex h-full flex-col p-4"><p className="text-xs text-muted-foreground">Account total ({t.currency})</p><Money value={t.total} currency={t.currency} className="mt-1 text-xl font-semibold" /></Card>)}{data?.cardBills?.map((t: any) => <Card key={`card-${t.currency}`} className="flex h-full flex-col p-4"><p className="text-xs text-muted-foreground">Credit card bills ({t.currency})</p><Money value={t.total} currency={t.currency} className="mt-1 text-xl font-semibold" />{t.daysUntilDue != null && <p className="mt-auto pt-2 text-xs text-muted-foreground">Due in {t.daysUntilDue} day{t.daysUntilDue === 1 ? '' : 's'} · {fmtDate(t.nextDueAt)}</p>}</Card>)}</div>
          <div className="grid items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {accounts.map((a) => (
              <Link key={a.id} to={`/accounts/${a.id}`}>
                <Card className="flex h-full flex-col p-4 transition-shadow hover:shadow-md">
                  <div className="flex min-h-6 items-start justify-between gap-3"><span className="min-w-0 break-words font-medium">{a.name}</span><Badge tone={a.status === 'active' ? 'neutral' : 'warn'}>{a.status === 'active' ? typeLabel(a.type) : a.status}</Badge></div>
                  {a.notes && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{a.notes}</p>}
                  <Money value={a.balance} currency={a.currency} className="mt-3 block text-2xl font-semibold" />
                  {a.type === 'credit_card' && a.availableCredit != null && <p className="mt-1 text-xs text-muted-foreground">Available credit <Money value={a.availableCredit} currency={a.currency} /></p>}
                </Card>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function AccountDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: a, error } = useGet<any>(['account'], `/accounts/${id}`);
  const txs = useGet<{ items: any[] }>(['transactions', 'acct'], '/transactions', { accountId: id, limit: 15 });
  const archive = useSend('POST', `/accounts/${id}/${a?.status === 'archived' ? 'unarchive' : 'archive'}`);
  const [editOpen, setEditOpen] = useState(false);
  const editForm = useForm<z.infer<typeof detailsSchema>>({ resolver: zodResolver(detailsSchema), defaultValues: { name: '', type: 'bank', notes: '', creditLimit: '', annualInterestRate: '0', interestEffectiveAt: '' } });
  const update = useSend('PATCH', `/accounts/${id}`, { onSuccess: () => setEditOpen(false) });
  const [stmt, setStmt] = useState('');
  const [res, setRes] = useState<any>(null);
  const reconcile = useSend<any, { statementBalance: string }>('POST', `/accounts/${id}/reconcile`, { onSuccess: setRes });
  if (error) return <ErrorBox error={error} />;
  if (!a) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-4">
      <PageHeader title={a.name} sub={`${typeLabel(a.type)} · ${a.currency}`} action={<div className="flex flex-wrap gap-2">{a.type === 'credit_card' ? <Button variant="outline" onClick={() => navigate(`/card-payment?account=${a.id}`)}>Pay card</Button> : <Button variant="outline" onClick={() => navigate('/transfers')}>Transfer</Button>}<Button variant="outline" onClick={() => { editForm.reset({ name: a.name, type: a.type, notes: a.notes ?? '', creditLimit: a.creditLimit ?? '', annualInterestRate: String(a.annualInterestRate ?? 0), interestEffectiveAt: a.interestEffectiveAt ? new Date(a.interestEffectiveAt).toISOString().slice(0, 10) : '' }); setEditOpen(true); }}>Edit account</Button><Button variant="outline" onClick={() => archive.mutate({})} loading={archive.isPending}>{a.status === 'archived' ? 'Unarchive' : 'Archive'}</Button></div>} />
      <Card className="p-5"><p className="text-sm text-muted-foreground">Current value</p><Money value={a.balance} currency={a.currency} className="text-3xl font-semibold" />{Number(a.annualInterestRate) > 0 && <p className="mt-1 text-xs text-muted-foreground">Includes estimated interest of {a.accruedInterest} at {a.annualInterestRate}% p.a. since {fmtDate(a.interestEffectiveAt)}. Based on your entered bank rate.</p>}<p className="mt-1 text-xs text-muted-foreground">Opening {a.openingBalance} · last reconciled {fmtDate(a.lastReconciledAt)}</p>{a.notes?.trim() && <p className="mt-3 text-sm text-muted-foreground">{a.notes}</p>}</Card>
      {a.type === 'credit_card' && <Card className="grid gap-3 p-5 sm:grid-cols-2"><div><p className="text-sm text-muted-foreground">Credit limit</p><Money value={a.creditLimit} currency={a.currency} className="text-lg font-semibold" /></div><div><p className="text-sm text-muted-foreground">Available credit</p><Money value={a.availableCredit} currency={a.currency} className="text-lg font-semibold" /></div><p className="text-xs text-muted-foreground sm:col-span-2">Record card purchases as expenses. Use Pay card to transfer a payment from another account.</p></Card>}
      <Modal open={editOpen} onOpenChange={setEditOpen} title="Edit account">
        <form onSubmit={editForm.handleSubmit(({ creditLimit, ...v }) => update.mutate({ ...v, notes: v.notes || null, creditLimit: v.type === 'credit_card' ? creditLimit : null, annualInterestRate: Number(v.annualInterestRate || 0), interestEffectiveAt: v.interestEffectiveAt ? new Date(`${v.interestEffectiveAt}T00:00:00`).toISOString() : null }))} className="space-y-4" noValidate>
          <Field label="Name" error={editForm.formState.errors.name?.message}><Input {...editForm.register('name')} /></Field>
          <Field label="Type" error={editForm.formState.errors.type?.message}><Select {...editForm.register('type')}>
            <optgroup label="Everyday accounts">{ACCOUNT_TYPES.everyday.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</optgroup>
            <optgroup label="Investments">{ACCOUNT_TYPES.investments.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</optgroup>
            <optgroup label="Other">{ACCOUNT_TYPES.other.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</optgroup>
          </Select></Field>
          {editForm.watch('type') === 'credit_card' && <Field label="Credit limit" error={editForm.formState.errors.creditLimit?.message}><Controller control={editForm.control} name="creditLimit" render={({ field }) => <MoneyInput {...field} />} /></Field>}
          {['bank', 'savings', 'current', 'fixed_deposit'].includes(editForm.watch('type')) && <div className="grid gap-3 sm:grid-cols-2"><Field label="Annual interest rate (%)" hint="Enter the rate supplied by your bank." error={editForm.formState.errors.annualInterestRate?.message}><Input type="number" min="0" max="100" step="0.01" {...editForm.register('annualInterestRate')} /></Field><Field label="Rate effective from"><Input type="date" {...editForm.register('interestEffectiveAt')} /></Field></div>}
          <Field label="Description (optional)" hint="A short note to help you identify this account." error={editForm.formState.errors.notes?.message}><Textarea rows={2} {...editForm.register('notes')} /></Field>
          {update.error && <ErrorBox error={update.error} />}
          <div className="flex gap-2"><Button type="submit" loading={update.isPending}>Save changes</Button><Button type="button" variant="outline" onClick={() => setEditOpen(false)} disabled={update.isPending}>Cancel</Button></div>
        </form>
      </Modal>
      <Card className="space-y-3 p-5">
        <h2 className="text-sm font-semibold">Reconcile with your statement</h2>
        <div className="flex gap-2"><MoneyInput placeholder="Statement balance" value={stmt} onChange={setStmt} aria-label="Statement balance" /><Button variant="outline" onClick={() => reconcile.mutate({ statementBalance: stmt })} loading={reconcile.isPending} disabled={!stmt}>Check</Button></div>
        {reconcile.error && <ErrorBox error={reconcile.error} />}
        {res && <p className="text-sm">{res.reconciled ? <Badge tone="good">Balances match</Badge> : <>Difference <Money value={res.difference} currency={a.currency} tone="auto" />. {res.hint}</>}</p>}
      </Card>
      <Card><div className="px-4 pt-4 text-sm font-semibold text-muted-foreground">Recent activity</div>{txs.data?.items.length ? <ul className="divide-y p-2">{txs.data.items.map((t) => <TxRow key={t.id} t={t} />)}</ul> : <Empty title="No activity" />}</Card>
    </div>
  );
}
