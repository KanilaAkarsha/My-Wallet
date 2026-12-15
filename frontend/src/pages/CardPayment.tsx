import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { useGet, useSend } from '@/components/ui/hooks';
import { Button, Card, ErrorBox, Field, Input, Money, MoneyInput, PageHeader, Select } from '@/components/ui/primitives';
import { toInputDate } from '@/lib/utils';

const schema = z.object({ cardAccountId: z.string().min(1, 'Choose a credit card'), fromAccountId: z.string().min(1, 'Choose a payment account'), amount: z.string().regex(/^\d{1,15}(\.\d{1,2})?$/, 'Enter a positive amount').refine((v) => Number(v) > 0, 'Enter a positive amount'), date: z.string().min(1) });
type Form = z.infer<typeof schema>;

export function CardPaymentPage() {
  const [params] = useSearchParams();
  const accounts = useGet<{ accounts: any[] }>(['accounts'], '/accounts');
  const f = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { cardAccountId: params.get('account') ?? '', fromAccountId: '', amount: '', date: toInputDate() } });
  const all = accounts.data?.accounts ?? [];
  const active = all.filter((a) => a.status === 'active');
  const card = active.find((a) => a.id === f.watch('cardAccountId') && a.type === 'credit_card');
  const sources = active.filter((a) => a.type !== 'credit_card' && (!card || a.currency === card.currency));
  const pay = useSend('POST', '/transfers', { idempotent: true, onSuccess: () => f.reset({ ...f.getValues(), amount: '', date: toInputDate() }) });

  useEffect(() => {
    if (card) f.setValue('amount', Math.max(0, Math.abs(Number(card.balance))).toFixed(2));
    else f.setValue('amount', '');
    f.setValue('fromAccountId', '');
  }, [card?.id]);

  return <div className="space-y-4">
    <PageHeader title="Pay credit card" sub="Choose where the payment comes from. The transfer reduces that account and pays down your card balance." />
    {accounts.error && <ErrorBox error={accounts.error} />}
    <Card className="max-w-2xl p-5">
      <form onSubmit={f.handleSubmit((v) => pay.mutate({ fromAccountId: v.fromAccountId, toAccountId: v.cardAccountId, amount: v.amount, date: new Date(`${v.date}T12:00:00+05:30`).toISOString(), description: 'Credit card payment' } as any))} className="space-y-4" noValidate>
        <Field label="Credit card" error={f.formState.errors.cardAccountId?.message}><Select {...f.register('cardAccountId')}><option value="">Choose a card…</option>{active.filter((a) => a.type === 'credit_card').map((a) => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</Select></Field>
        {card && <p className="text-sm text-muted-foreground">Current card balance: <Money value={card.balance} currency={card.currency} /></p>}
        <Field label="Pay from" error={f.formState.errors.fromAccountId?.message}><Select {...f.register('fromAccountId')}><option value="">Choose an account…</option>{sources.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</Select></Field>
        {card && !sources.length && <p className="text-sm text-muted-foreground">Add an active cash, bank, savings, or e-wallet account in {card.currency} to make this payment.</p>}
        <Field label={`Payment amount${card ? ` (${card.currency})` : ''}`} error={f.formState.errors.amount?.message}><Controller control={f.control} name="amount" render={({ field }) => <MoneyInput {...field} />}/></Field>
        <Field label="Payment date" error={f.formState.errors.date?.message}><Input type="date" {...f.register('date')} /></Field>
        {pay.error && <ErrorBox error={pay.error} />}
        <Button type="submit" className="w-full" loading={pay.isPending} disabled={!card || !sources.length}>Make payment</Button>
      </form>
    </Card>
  </div>;
}
