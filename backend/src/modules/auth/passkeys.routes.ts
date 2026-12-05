import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, AuthenticatorTransportFuture, RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { PasskeyChallenge, PasskeyCredential, User } from '../../database/models/index.js';
import { authed, requireAuth, SESSION_COOKIE } from '../../middleware/auth.js';
import { authLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { AppError, badRequest, conflict, unauthorized } from '../../shared/errors.js';
import { h } from '../../shared/http.js';
import { audit, createSession, verifyPasskeyLoginPassword } from './auth.service.js';

const challengeId = z.string().regex(/^[A-Za-z0-9_-]{20,40}$/);
const webAuthnResponse = z.record(z.unknown()).refine(
  (value) => typeof value.id === 'string' && typeof value.rawId === 'string' && value.response !== null && typeof value.response === 'object',
  'Invalid authenticator response',
);
const registerVerifyBody = z.object({
  challengeId,
  name: z.string().trim().min(1).max(60),
  response: webAuthnResponse,
}).strict();
const loginOptionsBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
}).strict();
const loginVerifyBody = z.object({ challengeId, response: webAuthnResponse }).strict();
const credentialParams = z.object({ id: z.string().regex(/^[0-9a-f]{24}$/) }).strict();

const relyingParty = () => ({
  rpID: new URL(env().APP_ORIGIN).hostname,
  origin: new URL(env().APP_ORIGIN).origin,
});
const acceptedTransports = new Set<string>(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb']);
const validTransports = (value: unknown): AuthenticatorTransportFuture[] =>
  Array.isArray(value) ? value.filter((item): item is AuthenticatorTransportFuture => typeof item === 'string' && acceptedTransports.has(item)) : [];
const newChallengeId = () => randomBytes(24).toString('base64url');
const expiresAt = () => new Date(Date.now() + 5 * 60_000);

export const passkeysRouter = Router();

passkeysRouter.get('/', requireAuth, h(async (req, res) => {
  const { userId } = authed(req);
  const credentials: { _id: unknown; name: string; createdAt: Date }[] = await PasskeyCredential.find({ userId }).select('name createdAt').sort({ createdAt: 1 }).lean();
  res.json({ passkeys: credentials.map((credential) => ({ id: String(credential._id), name: credential.name, createdAt: credential.createdAt })) });
}));

passkeysRouter.post('/register/options', requireAuth, authLimiter(), h(async (req, res) => {
  const { userId, sessionId } = authed(req);
  const user = await User.findById(userId).select('email publicName').lean();
  if (!user) throw unauthorized();
  const credentials: { credentialId: string; transports: string[] }[] = await PasskeyCredential.find({ userId }).select('credentialId transports').lean();
  if (credentials.length >= 10) throw conflict('You can register up to 10 passkeys or security keys.');
  const { rpID } = relyingParty();
  const options = await generateRegistrationOptions({
    rpName: 'MyWallet',
    rpID,
    userID: new Uint8Array(Buffer.from(userId)),
    userName: user.email,
    userDisplayName: user.publicName ?? user.email,
    attestationType: 'none',
    excludeCredentials: credentials.map((credential) => ({
      id: credential.credentialId,
      transports: validTransports(credential.transports),
    })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
  const id = newChallengeId();
  await PasskeyChallenge.create({ challengeId: id, userId, sessionId, purpose: 'register', challenge: options.challenge, expiresAt: expiresAt() });
  res.json({ challengeId: id, options });
}));

passkeysRouter.post('/register/verify', requireAuth, authLimiter(), validate({ body: registerVerifyBody }), h(async (req, res) => {
  const { userId, sessionId } = authed(req);
  const pending = await PasskeyChallenge.findOneAndDelete({
    challengeId: req.body.challengeId,
    userId,
    sessionId,
    purpose: 'register',
    expiresAt: { $gt: new Date() },
  }).lean();
  if (!pending) throw badRequest('Passkey setup expired. Start again.');
  const { rpID, origin } = relyingParty();
  const result = await verifyRegistrationResponse({
    response: req.body.response as unknown as RegistrationResponseJSON,
    expectedChallenge: pending.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: false,
  });
  if (!result.verified || !result.registrationInfo) throw badRequest('The passkey could not be verified.');
  const credential = result.registrationInfo.credential;
  const response = req.body.response as Record<string, unknown>;
  const authenticatorResponse = response.response as Record<string, unknown>;
  const transports = validTransports(authenticatorResponse.transports);
  await PasskeyCredential.create({
    userId,
    credentialId: credential.id,
    publicKey: Buffer.from(credential.publicKey),
    counter: credential.counter,
    transports,
    name: req.body.name,
  });
  res.status(201).json({ added: true });
}));

passkeysRouter.delete('/:id', requireAuth, validate({ params: credentialParams }), h(async (req, res) => {
  const { userId } = authed(req);
  const result = await PasskeyCredential.deleteOne({ _id: req.params.id, userId });
  if (!result.deletedCount) throw badRequest('Passkey not found');
  res.status(204).end();
}));

passkeysRouter.post('/login/options', authLimiter(), validate({ body: loginOptionsBody }), h(async (req, res) => {
  const userId = await verifyPasskeyLoginPassword(req.body.email, req.body.password, {
    userAgent: req.header('user-agent'),
    ip: req.ip,
    requestId: String(req.id),
  });
  const credentials: { credentialId: string; transports: string[] }[] = await PasskeyCredential.find({ userId }).select('credentialId transports').lean();
  if (!credentials.length) throw unauthorized('No passkey is registered for this account');
  const { rpID } = relyingParty();
  const options = await generateAuthenticationOptions({
    rpID,
    allowCredentials: credentials.map((credential) => ({
      id: credential.credentialId,
      transports: validTransports(credential.transports),
    })),
    userVerification: 'preferred',
  });
  const id = newChallengeId();
  await PasskeyChallenge.create({ challengeId: id, userId, purpose: 'login', challenge: options.challenge, expiresAt: expiresAt() });
  res.json({ challengeId: id, options });
}));

passkeysRouter.post('/login/verify', authLimiter(), validate({ body: loginVerifyBody }), h(async (req, res) => {
  const pending = await PasskeyChallenge.findOneAndDelete({
    challengeId: req.body.challengeId,
    purpose: 'login',
    expiresAt: { $gt: new Date() },
  }).lean();
  if (!pending) throw unauthorized('Passkey sign-in expired. Try again.');
  const credentialId = String(req.body.response.id);
  const credential = await PasskeyCredential.findOne({ userId: pending.userId, credentialId }).lean();
  if (!credential) throw unauthorized('Passkey was not recognized');
  const { rpID, origin } = relyingParty();
  const result = await verifyAuthenticationResponse({
    response: req.body.response as unknown as AuthenticationResponseJSON,
    expectedChallenge: pending.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    credential: {
      id: credential.credentialId,
      publicKey: new Uint8Array(credential.publicKey),
      counter: credential.counter,
      transports: validTransports(credential.transports),
    },
    requireUserVerification: false,
  });
  if (!result.verified) throw unauthorized('Passkey could not be verified');
  const counterUpdate = await PasskeyCredential.updateOne(
    { _id: credential._id, counter: credential.counter },
    { $set: { counter: result.authenticationInfo.newCounter } },
  );
  if (!counterUpdate.modifiedCount && result.authenticationInfo.newCounter !== credential.counter) {
    throw new AppError(401, 'PASSKEY_REPLAY', 'Passkey authentication was rejected. Try again.');
  }
  const user = await User.findById(pending.userId).select('status emailVerifiedAt lockedUntil');
  if (!user || user.status !== 'active' || (user.lockedUntil && user.lockedUntil > new Date()) || (env().requireEmailVerification && !user.emailVerifiedAt)) throw unauthorized('Account unavailable');
  const session = await createSession(user._id, { userAgent: req.header('user-agent'), ip: req.ip, requestId: String(req.id) });
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null } });
  await audit('auth.passkey_login', user._id, { requestId: String(req.id) }, session.sessionId);
  res.cookie(SESSION_COOKIE, session.sid, {
    httpOnly: true,
    secure: env().isProd || env().COOKIE_SAMESITE === 'none',
    sameSite: env().COOKIE_SAMESITE,
    domain: env().COOKIE_DOMAIN,
    path: '/',
    expires: session.expiresAt,
  });
  res.json({ csrfToken: session.csrf });
}));
