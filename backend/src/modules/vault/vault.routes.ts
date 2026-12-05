import { promises as fs } from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  Account, Attachment, AuditLog, Bill, BillingSubscription, Budget, Category, Debt, DebtPayment,
  EncryptedVault, FinancialInsight, IdempotencyRecord, Notification, Payment, Profile,
  RecurringOccurrence, RecurringTransaction, SavingsContribution, SavingsGoal, Session,
  Subscription, Transaction, User,
} from '../../database/models/index.js';
import { authed, requireAuth } from '../../middleware/auth.js';
import { authLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { AppError, badRequest, conflict } from '../../shared/errors.js';
import { h } from '../../shared/http.js';
import { clearUserCache } from '../../shared/cache.js';
import { sha256Hex } from '../../utils/crypto.js';

const wrappedKey = z.object({
  salt: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  ciphertext: z.string().min(40).max(128),
  iterations: z.literal(310000),
}).strict();
const payload = z.string()
  .max(15_800_000)
  .regex(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/, 'Invalid encrypted vault payload');
const initializeBody = z.object({
  schemaVersion: z.literal(1),
  encryptedPayload: payload,
  passwordWrap: wrappedKey,
  recoveryWrap: wrappedKey,
}).strict();
const identityBody = z.object({
  name: z.string().trim().min(1).max(80).nullable().optional(),
  phone: z.string().trim().regex(/^\+?[0-9][0-9 ()-]{5,30}$/).nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one identity field is required');
const revisionBody = z.object({ expectedRevision: z.number().int().min(1) }).strict();
const dataBody = revisionBody.extend({ encryptedPayload: payload }).strict();
const keysBody = revisionBody.extend({ passwordWrap: wrappedKey, recoveryWrap: wrappedKey }).strict();

async function finalizeLegacyCleanup(userId: string): Promise<void> {
  try {
    await clearUserCache(userId);
    const uploads = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), 'uploads'));
    const userUploadDir = path.resolve(uploads, userId);
    if (!userUploadDir.startsWith(`${uploads}${path.sep}`)) throw new Error('invalid user upload path');
    await fs.rm(userUploadDir, { recursive: true, force: true });
  } catch {
    throw new AppError(503, 'VAULT_CLEANUP_PENDING', 'The vault is enabled, but legacy cache/file cleanup is incomplete. Retry cleanup before continuing.');
  }
}

export const vaultRouter = Router();
vaultRouter.use(requireAuth);
vaultRouter.use(express.json({ limit: '16mb', strict: true }));

vaultRouter.get('/', h(async (req, res) => {
  const { userId } = authed(req);
  const record = await EncryptedVault.findOne({ userId }).select('+encryptedPayload').lean();
  const [user, profile] = await Promise.all([
    User.findById(userId).select('publicName phone email').lean(),
    Profile.findOne({ userId }).select('displayName phone').lean(),
  ]);
  if (!record) return void res.json({ enabled: false, name: user?.publicName ?? profile?.displayName ?? null, phone: user?.phone ?? profile?.phone ?? null, email: user?.email });
  res.json({
    enabled: true,
    schemaVersion: record.schemaVersion,
    revision: record.revision,
    encryptedPayload: record.encryptedPayload,
    passwordWrap: record.passwordWrap,
    recoveryWrap: record.recoveryWrap,
    name: user?.publicName ?? profile?.displayName ?? null,
    phone: user?.phone ?? profile?.phone ?? null,
    email: user?.email,
  });
}));

vaultRouter.patch('/identity', validate({ body: identityBody }), h(async (req, res) => {
  const { userId } = authed(req);
  const set: Record<string, unknown> = {};
  if (req.body.name !== undefined) set.publicName = req.body.name;
  if (req.body.phone !== undefined) set.phone = req.body.phone;
  await User.updateOne({ _id: userId }, { $set: set });
  res.json({ name: req.body.name, phone: req.body.phone });
}));

/** Stores an opaque client-encrypted backup and removes every legacy server-readable finance record. */
vaultRouter.post('/initialize', authLimiter(), validate({ body: initializeBody }), h(async (req, res) => {
  const { userId } = authed(req);
  if (await EncryptedVault.exists({ userId })) throw conflict('Encrypted vault is already enabled');
  const subscription: any = await BillingSubscription.findOne({ userId }).lean();
  const hasLiveProviderPlan = subscription?.providerSubscriptionId && (
    ['active', 'trialing', 'past_due'].includes(subscription.status) ||
    (subscription.currentPeriodEnd && subscription.currentPeriodEnd > new Date())
  );
  if (hasLiveProviderPlan) throw new AppError(409, 'ACTIVE_BILLING', 'Cancel the external paid subscription and wait until its billing period ends before migrating to vault mode.');

  const attachmentDocs: any[] = await Attachment.find({ userId }).select('+storageKey').lean();
  const user: any = await User.findById(userId).select('+googleSub').lean();
  if (!user || user.status !== 'active') throw badRequest('Account unavailable');
  const profile: any = await Profile.findOne({ userId }).lean();
  const uploads = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), 'uploads'));
  const userUploadDir = path.resolve(uploads, userId);
  if (!userUploadDir.startsWith(`${uploads}${path.sep}`)) throw new AppError(500, 'INVALID_ATTACHMENT_PATH', 'Could not safely remove legacy attachments.');
  attachmentDocs.forEach((a) => {
    const full = path.resolve(uploads, a.storageKey);
    if (!full.startsWith(`${userUploadDir}${path.sep}`)) throw new AppError(500, 'INVALID_ATTACHMENT_PATH', 'Could not safely remove a legacy attachment.');
  });

  const session = await mongoose.startSession();
  try {
    await clearUserCache(userId);
    await session.withTransaction(async () => {
      const alreadyExists = await EncryptedVault.exists({ userId }).session(session);
      if (alreadyExists) throw conflict('Encrypted vault is already enabled');
      await EncryptedVault.create([{
        userId,
        schemaVersion: req.body.schemaVersion,
        revision: 1,
        encryptedPayload: req.body.encryptedPayload,
        passwordWrap: req.body.passwordWrap,
        recoveryWrap: req.body.recoveryWrap,
      }], { session });

      const owned = { userId };
      for (const model of [
        Transaction, Account, Budget, SavingsGoal, SavingsContribution, Debt, DebtPayment,
        Bill, RecurringTransaction, RecurringOccurrence, Subscription, Notification,
        FinancialInsight, Attachment, IdempotencyRecord, Profile, BillingSubscription, Payment,
      ]) await model.deleteMany(owned, { session });
      await Category.deleteMany({ userId: user._id }, { session });
      await Session.updateMany(owned, { $unset: { userAgent: 1, ipPrefix: 1, rotatedFrom: 1 } }, { session });
      await AuditLog.deleteMany(owned, { session });
      await User.updateOne(
        { _id: user._id },
        { $set: {
          publicName: user.publicName ?? profile?.displayName,
          phone: user.phone ?? profile?.phone,
          ...(user.googleSub ? { googleSub: `sha256:${sha256Hex(user.googleSub)}` } : {}),
        } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }

  await finalizeLegacyCleanup(userId);
  res.status(201).json({
    enabled: true,
    revision: 1,
    note: 'Legacy financial records were removed. The server stores only encrypted vault content and wrapped keys.',
  });
}));

vaultRouter.post('/restore', authLimiter(), validate({ body: initializeBody }), h(async (req, res) => {
  const { userId } = authed(req);
  if (await EncryptedVault.exists({ userId })) throw conflict('Encrypted vault is already enabled');
  const subscription: any = await BillingSubscription.findOne({ userId }).lean();
  const hasLiveProviderPlan = subscription?.providerSubscriptionId && (
    ['active', 'trialing', 'past_due'].includes(subscription.status) ||
    (subscription.currentPeriodEnd && subscription.currentPeriodEnd > new Date())
  );
  if (hasLiveProviderPlan) throw new AppError(409, 'ACTIVE_BILLING', 'Cancel the external paid subscription and wait until its billing period ends before restoring vault mode.');

  const owned = { userId };
  const legacyModels = [
    Transaction, Account, Category, Budget, SavingsGoal, SavingsContribution, Debt, DebtPayment,
    Bill, RecurringTransaction, RecurringOccurrence, Subscription, Notification,
    FinancialInsight, Attachment, IdempotencyRecord,
  ];
  const counts = await Promise.all(legacyModels.map((model) => model.countDocuments(owned)));
  if (counts.some((count) => count > 0)) throw conflict('This account still has legacy data. Use the migration flow instead of restoring a backup.');
  const [user, profile] = await Promise.all([
    User.findById(userId).select('+googleSub').lean(),
    Profile.findOne({ userId }).lean(),
  ]);
  if (!user || user.status !== 'active') throw badRequest('Account unavailable');

  const session = await mongoose.startSession();
  try {
    await clearUserCache(userId);
    await session.withTransaction(async () => {
      if (await EncryptedVault.exists({ userId }).session(session)) throw conflict('Encrypted vault is already enabled');
      await EncryptedVault.create([{
        userId,
        schemaVersion: req.body.schemaVersion,
        revision: 1,
        encryptedPayload: req.body.encryptedPayload,
        passwordWrap: req.body.passwordWrap,
        recoveryWrap: req.body.recoveryWrap,
      }], { session });
      await Profile.deleteMany(owned, { session });
      await BillingSubscription.deleteMany(owned, { session });
      await Payment.deleteMany(owned, { session });
      await Session.updateMany(owned, { $unset: { userAgent: 1, ipPrefix: 1, rotatedFrom: 1 } }, { session });
      await AuditLog.deleteMany(owned, { session });
      await User.updateOne(
        { _id: user._id },
        { $set: {
          publicName: user.publicName ?? profile?.displayName,
          phone: user.phone ?? profile?.phone,
          ...(user.googleSub ? { googleSub: `sha256:${sha256Hex(user.googleSub)}` } : {}),
        } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  await finalizeLegacyCleanup(userId);
  res.status(201).json({ enabled: true, revision: 1 });
}));

vaultRouter.post('/cleanup', h(async (req, res) => {
  const { userId } = authed(req);
  if (!(await EncryptedVault.exists({ userId }))) throw badRequest('Encrypted vault is not enabled');
  await finalizeLegacyCleanup(userId);
  res.json({ cleaned: true });
}));

vaultRouter.put('/data', validate({ body: dataBody }), h(async (req, res) => {
  const { userId } = authed(req);
  const updated = await EncryptedVault.findOneAndUpdate(
    { userId, revision: req.body.expectedRevision },
    { $set: { encryptedPayload: req.body.encryptedPayload }, $inc: { revision: 1 } },
    { new: true },
  ).select('revision').lean();
  if (!updated) {
    if (!(await EncryptedVault.exists({ userId }))) throw badRequest('Encrypted vault is not enabled');
    throw conflict('Vault changed on another device. Reload before saving.');
  }
  res.json({ revision: updated.revision });
}));

vaultRouter.put('/keys', validate({ body: keysBody }), h(async (req, res) => {
  const { userId } = authed(req);
  const updated = await EncryptedVault.findOneAndUpdate(
    { userId, revision: req.body.expectedRevision },
    { $set: { passwordWrap: req.body.passwordWrap, recoveryWrap: req.body.recoveryWrap }, $inc: { revision: 1 } },
    { new: true },
  ).select('revision').lean();
  if (!updated) {
    if (!(await EncryptedVault.exists({ userId }))) throw badRequest('Encrypted vault is not enabled');
    throw conflict('Vault changed on another device. Reload before saving.');
  }
  res.json({ revision: updated.revision });
}));
