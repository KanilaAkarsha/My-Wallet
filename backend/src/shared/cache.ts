import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * Optional Redis cache for READ-ONLY derived views (chart series, report tables).
 * Rules: keys always contain the user id; a per-user version number is bumped on every successful write,
 * so stale data cannot outlive a change; balances and anything authoritative are NEVER served from here.
 */
let client: Redis | null | undefined;
let lastRedisWarningAt = 0;
let suppressedRedisErrors = 0;

export function redactRedisError(message: string): string {
  return message.replace(/(rediss?:\/\/|\/\/)[^/\s@]+@/gi, '$1[redacted]@').slice(0, 200);
}

export function redis(): Redis | null {
  if (client !== undefined) return client;
  const url = env().REDIS_URL;
  if (!url) return (client = null);
  client = new Redis(url, { maxRetriesPerRequest: 2, enableOfflineQueue: false, lazyConnect: false });
  client.on('error', (e) => {
    const now = Date.now();
    if (now - lastRedisWarningAt < 30_000) {
      suppressedRedisErrors++;
      return;
    }
    const errCode = 'code' in e && typeof e.code === 'string' ? e.code : undefined;
    const errMessage = redactRedisError(e.message);
    logger.warn({ errName: e.name, errCode, errMessage, suppressed: suppressedRedisErrors }, 'redis error');
    lastRedisWarningAt = now;
    suppressedRedisErrors = 0;
  });
  client.on('ready', () => {
    lastRedisWarningAt = 0;
    suppressedRedisErrors = 0;
  });
  return client;
}
export async function closeRedis(): Promise<void> {
  if (client) await client.quit().catch(() => undefined);
  client = undefined;
}

const verKey = (userId: string) => `mw:u:${userId}:ver`;

export async function bumpVersion(userId: string): Promise<void> {
  try {
    await redis()?.incr(verKey(userId));
  } catch {
    /* cache is best-effort */
  }
}

export async function cached<T>(userId: string, name: string, ttlSeconds: number, compute: () => Promise<T>): Promise<T> {
  const r = redis();
  if (!r) return compute();
  try {
    const ver = (await r.get(verKey(userId))) ?? '0';
    const key = `mw:u:${userId}:v${ver}:${name}`;
    const hit = await r.get(key);
    if (hit) return JSON.parse(hit) as T;
    const value = await compute();
    await r.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    return value;
  } catch {
    return compute();
  }
}
