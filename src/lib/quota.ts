/**
 * Global, cross-process quota and sync lock, stored in PostgreSQL so every
 * runtime (GitHub Actions sync, Vercel cron fallback, any server instance)
 * shares one counter. Server-only.
 *
 *   CARAPIS_DAILY_LIMIT   hard cap per UTC day (default 100 = Carapis Free)
 *   Fails closed when the counter is unreachable, except inside
 *   withEmergencyQuota() (storefront DB empty/unreachable — see below).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { prisma } from '@/lib/prisma';

if (typeof window !== 'undefined') {
  throw new Error('quota must never be imported on the client.');
}

export const CARAPIS_DAILY_LIMIT = Number(process.env.CARAPIS_DAILY_LIMIT ?? 100);

export class QuotaExceededError extends Error {
  constructor(message = 'Daily Carapis quota reached') {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

/**
 * Emergency context: the storefront's database is empty or unreachable, so the
 * live backup may fetch (bounded by the live cache TTL per server instance).
 * In this context only, an unreachable quota counter does not block the call —
 * the site must never go to zero vehicles. A reachable counter is always
 * enforced, including here.
 */
const emergency = new AsyncLocalStorage<boolean>();
export function withEmergencyQuota<T>(fn: () => Promise<T>): Promise<T> {
  return emergency.run(true, fn);
}

/** Atomically reserve one upstream request for `provider` today (UTC).
 * Throws when the daily cap is reached. Returns today's count. */
export async function reserveUpstreamRequest(provider: string, limit: number): Promise<number> {
  let rows: { used: number }[];
  try {
    rows = await prisma.$queryRaw<{ used: number }[]>`
      INSERT INTO "ApiQuota" ("provider", "day", "used", "updatedAt")
      VALUES (${provider}, (now() AT TIME ZONE 'UTC')::date, 1, now())
      ON CONFLICT ("provider", "day")
      DO UPDATE SET "used" = "ApiQuota"."used" + 1, "updatedAt" = now()
      WHERE "ApiQuota"."used" < ${limit}
      RETURNING "used"`;
  } catch (error) {
    // Fail closed across all runtimes, even during a database outage.
    throw new QuotaExceededError(
      `Quota counter unavailable — refusing upstream call (${error instanceof Error ? error.message : 'db error'})`,
    );
  }
  if (!rows.length || rows[0].used > limit) {
    throw new QuotaExceededError(`Daily ${provider} quota of ${limit} reached`);
  }
  return Number(rows[0].used);
}

/** One Carapis request against the shared CARAPIS_DAILY_LIMIT. */
export function reserveCarapisRequest(): Promise<number> {
  return reserveUpstreamRequest('carapis', CARAPIS_DAILY_LIMIT);
}

/** Requests used today (UTC); 0 when nothing recorded or the DB is down. */
export function carapisUsedToday(): Promise<number> {
  return upstreamUsedToday('carapis');
}

/** Requests used today (UTC) for any provider; 0 when none or DB down. */
export async function upstreamUsedToday(provider: string): Promise<number> {
  try {
    const rows = await prisma.$queryRaw<{ used: number }[]>`
      SELECT "used" FROM "ApiQuota"
      WHERE "provider" = ${provider} AND "day" = (now() AT TIME ZONE 'UTC')::date`;
    return rows.length ? Number(rows[0].used) : 0;
  } catch {
    return 0;
  }
}

const LOCK_STALE_MINUTES = Number(process.env.SYNC_LOCK_STALE_MINUTES ?? 120);

/** Try to take the single sync lock. Returns a release function, or null when
 * another sync is running (a lock older than SYNC_LOCK_STALE_MINUTES is
 * considered abandoned and can be taken over). */
export async function acquireSyncLock(holder: string): Promise<(() => Promise<void>) | null> {
  await prisma.$executeRaw`INSERT INTO "SyncLock" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING`;
  const taken = await prisma.$executeRaw`
    UPDATE "SyncLock" SET "holder" = ${holder}, "acquiredAt" = now()
    WHERE "id" = 1 AND ("holder" IS NULL
      OR "acquiredAt" < now() - make_interval(mins => ${LOCK_STALE_MINUTES}))`;
  if (taken !== 1) return null;
  return async () => {
    await prisma.$executeRaw`
      UPDATE "SyncLock" SET "holder" = NULL, "acquiredAt" = NULL
      WHERE "id" = 1 AND "holder" = ${holder}`;
  };
}
