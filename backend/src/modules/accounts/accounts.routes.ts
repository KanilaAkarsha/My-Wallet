import { Router } from 'express';
import { z } from 'zod';
import { ACCOUNT_TYPES, Account, Transaction } from '../../database/models/index.js';
import { oid } from '../../database/models/common.js';
import { authed, requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { enforceLimit } from '../billing/limits.js';
import { reconcile } from '../../services/finance/ledger.js';
import { accountBalance, allBalances, balanceWithInterest, userProfile } from '../../services/ledger.service.js';
import { conflict } from '../../shared/errors.js';
import { currencyCode, h, idParams, isoDate, money, signedDecimal, toMinor } from '../../shared/http.js';
import { findOwned } from '../../shared/ownership.js';
import { isSupportedCurrency } from '../../services/finance/money.js';
import { badRequest } from '../../shared/errors.js';

const createBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    type: z.enum(ACCOUNT_TYPES),
    currency: currencyCode.optional(),
    openingBalance: signedDecimal.default('0'),
    creditLimit: signedDecimal.optional(),
    notes: z.string().trim().max(500).optional(),
    hidden: z.boolean().optional(),
    annualInterestRate: z.number().min(0).max(100).optional(),
    interestEffectiveAt: isoDate.optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.type === 'credit_card' && (!body.creditLimit || Number(body.creditLimit) <= 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['creditLimit'], message: 'A credit limit is required for credit cards' });
    }
    if (body.type !== 'credit_card' && body.creditLimit !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['creditLimit'], message: 'Credit limits are only for credit cards' });
    }
  });
const updateBody = z.object({
  name: z.string().trim().min(1).max(80),
  notes: z.string().trim().max(500).nullable(),
  hidden: z.boolean(),
  type: z.enum(ACCOUNT_TYPES),
  creditLimit: signedDecimal.nullable(),
  annualInterestRate: z.number().min(0).max(100),
  interestEffectiveAt: isoDate.nullable(),
}).partial().strict();

export const dto = (a: any, balanceMinor?: bigint) => ({
  id: String(a._id),
  name: a.name,
  type: a.type,
  currency: a.currency,
  openingBalance: money(BigInt(a.openingBalanceMinor), a.currency),
  annualInterestRate: Number(a.annualInterestRateBps ?? 0) / 100,
  interestEffectiveAt: a.interestEffectiveAt ?? null,
  ...(a.creditLimitMinor !== undefined ? {
    creditLimit: money(BigInt(a.creditLimitMinor), a.currency),
    ...(balanceMinor !== undefined ? { availableCredit: money(BigInt(a.creditLimitMinor) + balanceMinor, a.currency) } : {}),
  } : {}),
  ...(balanceMinor !== undefined ? (() => {
    const { balanceMinor: currentMinor, accruedInterestMinor } = balanceWithInterest(a, balanceMinor);
    return { balance: money(currentMinor, a.currency), balanceMinor: currentMinor.toString(), accruedInterest: money(accruedInterestMinor, a.currency), ledgerBalance: money(balanceMinor, a.currency) };
  })() : {}),
  notes: a.notes ?? null,
  hidden: !!a.hidden,
  status: a.status,
  lastReconciledAt: a.lastReconciledAt ?? null,
  createdAt: a.createdAt,
});

export const accountsRouter = Router();
accountsRouter.use(requireAuth);

accountsRouter.get('/', validate({ query: z.object({ includeArchived: z.enum(['true', 'false']).default('false') }) }), h(async (req, res) => {
  const { userId } = authed(req);
  const map = await allBalances(userId, req.query.includeArchived === 'true');
  const accounts = [...map.values()].map(({ account, balanceMinor }) => dto(account, balanceMinor)).sort((a, b) => a.name.localeCompare(b.name));
  // Totals are per currency: balances in different currencies are never added together.
  const totals: Record<string, bigint> = {};
  const cardBills: Record<string, bigint> = {};
  for (const { account, balanceMinor } of map.values()) if (!account.hidden) {
    const currentMinor = balanceWithInterest(account, balanceMinor).balanceMinor;
    if (account.type === 'credit_card') cardBills[account.currency] = (cardBills[account.currency] ?? 0n) + (currentMinor < 0n ? -currentMinor : 0n);
    else totals[account.currency] = (totals[account.currency] ?? 0n) + currentMinor;
  }
  const cardAccountIds = [...map.values()].filter(({ account }) => account.type === 'credit_card' && !account.hidden).map(({ account }) => account._id);
  const dueRows: any[] = cardAccountIds.length ? await Transaction.find({ userId: oid(userId), accountId: { $in: cardAccountIds }, type: 'expense', status: 'posted', deletedAt: null, cardPaymentDueAt: { $ne: null } }).select('cardPaymentDueAt').lean() : [];
  const nextDueAt = dueRows.map((t) => t.cardPaymentDueAt as Date).sort((a, b) => a.getTime() - b.getTime())[0];
  const daysUntilDue = nextDueAt ? Math.max(0, Math.ceil((nextDueAt.getTime() - Date.now()) / 86_400_000)) : null;
  res.json({ accounts, totals: Object.entries(totals).map(([currency, v]) => ({ currency, total: money(v, currency) })), cardBills: Object.entries(cardBills).map(([currency, v]) => ({ currency, total: money(v, currency), ...(nextDueAt ? { nextDueAt, daysUntilDue } : {}) })) });
}));

accountsRouter.post('/', enforceLimit('accounts', Account, { status: 'active' }), validate({ body: createBody }), h(async (req, res) => {
  const { userId } = authed(req);
  const b = req.body as z.infer<typeof createBody>;
  const currency = b.currency ?? (await userProfile(userId)).currency;
  if (!isSupportedCurrency(currency)) throw badRequest('Unsupported currency');
  try {
    const a = await Account.create({
      userId, name: b.name, type: b.type, currency,
      openingBalanceMinor: b.type === 'credit_card' ? 0n : toMinor(b.openingBalance, currency),
      creditLimitMinor: b.creditLimit === undefined ? undefined : toMinor(b.creditLimit, currency),
      notes: b.notes, hidden: b.hidden ?? false,
      annualInterestRateBps: Math.round((b.annualInterestRate ?? 0) * 100), interestEffectiveAt: b.interestEffectiveAt,
    });
    res.status(201).json(dto(a, BigInt(a.openingBalanceMinor)));
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw conflict('You already have an account with this name');
    throw e;
  }
}));

accountsRouter.get('/:id', validate({ params: idParams }), h(async (req, res) => {
  const { userId } = authed(req);
  const a = await findOwned(Account, userId, req.params.id, 'Account', { deletedAt: null });
  res.json(dto(a, await accountBalance(userId, a)));
}));

accountsRouter.patch('/:id', validate({ params: idParams, body: updateBody }), h(async (req, res) => {
  const { userId } = authed(req);
  const a = await findOwned(Account, userId, req.params.id, 'Account', { deletedAt: null });
  const { creditLimit, ...fields } = req.body as z.infer<typeof updateBody>;
  Object.assign(a, fields);
  if (req.body.annualInterestRate !== undefined) a.annualInterestRateBps = Math.round(req.body.annualInterestRate * 100);
  if (req.body.interestEffectiveAt !== undefined) a.interestEffectiveAt = req.body.interestEffectiveAt ?? undefined;
  if (creditLimit !== undefined) {
    if (creditLimit === null) a.creditLimitMinor = undefined;
    else {
      const limitMinor = toMinor(creditLimit, a.currency);
      if (limitMinor <= 0n) throw badRequest('Credit limit must be greater than zero');
      a.creditLimitMinor = limitMinor;
    }
  }
  if (a.type === 'credit_card' && a.creditLimitMinor === undefined) throw badRequest('A credit limit is required for credit cards');
  if (a.type !== 'credit_card') {
    if (creditLimit !== undefined && creditLimit !== null) throw badRequest('Credit limits are only for credit cards');
    a.creditLimitMinor = undefined;
  }
  try {
    await a.save();
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw conflict('You already have an account with this name');
    throw e;
  }
  res.json(dto(a, await accountBalance(userId, a)));
}));

/** Archive keeps all history. Hard deletion of accounts is intentionally unsupported. */
accountsRouter.post('/:id/archive', validate({ params: idParams }), h(async (req, res) => {
  const { userId } = authed(req);
  const a = await findOwned(Account, userId, req.params.id, 'Account', { deletedAt: null });
  a.status = 'archived';
  await a.save();
  res.json(dto(a, await accountBalance(userId, a)));
}));
accountsRouter.post('/:id/unarchive', validate({ params: idParams }), enforceLimit('accounts', Account, { status: 'active' }), h(async (req, res) => {
  const { userId } = authed(req);
  const a = await findOwned(Account, userId, req.params.id, 'Account', { deletedAt: null });
  a.status = 'active';
  await a.save();
  res.json(dto(a, await accountBalance(userId, a)));
}));

/** Reconciliation: compare computed balance with a statement balance; reports the discrepancy. */
accountsRouter.post('/:id/reconcile', validate({ params: idParams, body: z.object({ statementBalance: signedDecimal, asOf: isoDate.optional() }).strict() }), h(async (req, res) => {
  const { userId } = authed(req);
  const a = await findOwned(Account, userId, req.params.id, 'Account', { deletedAt: null });
  const statementMinor = toMinor(req.body.statementBalance, a.currency);
  const computed = await accountBalance(userId, a);
  const r = reconcile({ openingBalanceMinor: computed, currency: a.currency, entries: [], statementBalanceMinor: statementMinor });
  const pending = await Transaction.countDocuments({ userId: oid(userId), accountId: a._id, status: 'pending', deletedAt: null });
  if (r.reconciled) {
    a.lastReconciledAt = new Date();
    a.lastStatementBalanceMinor = statementMinor;
    await a.save();
  }
  res.json({
    reconciled: r.reconciled,
    computedBalance: money(r.computedMinor, a.currency),
    statementBalance: money(statementMinor, a.currency),
    difference: money(r.differenceMinor, a.currency),
    pendingTransactions: pending,
    hint: r.reconciled ? null : 'Check for missing, duplicated or pending transactions, or record an adjustment for the difference.',
  });
}));
