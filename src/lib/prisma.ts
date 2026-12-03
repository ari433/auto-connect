import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const PLACEHOLDER_URL = 'postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder';

/**
 * Add a short connect timeout when one isn't already set.
 *
 * Without this, an unreachable/misconfigured database (e.g. a Neon connection
 * string that isn't the pooled one, on a serverless host) can hang a request
 * for a long time instead of failing fast. The catalogue facade (`read()` in
 * `src/lib/catalog`) depends on a quick failure to fall back to the live
 * Carapis provider — a slow hang here is what makes the whole site look dead,
 * not just the database-backed pages.
 */
function withConnectTimeout(url: string): string {
  if (url === PLACEHOLDER_URL || /[?&]connect_timeout=/.test(url)) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}connect_timeout=5`;
}

/**
 * Supabase's direct host (db.<ref>.supabase.co) resolves to IPv6 only, which
 * Vercel functions cannot reach ("Can't reach database server"). When
 * SUPABASE_POOLER_HOST is set (e.g. aws-0-eu-west-1.pooler.supabase.com), use
 * the Supavisor transaction pooler instead — same credentials, IPv4, and the
 * right mode for short-lived serverless connections. Mirrors scripts/db-url.mjs.
 */
function toSupabasePooler(raw: string): string {
  const host = process.env.SUPABASE_POOLER_HOST?.trim();
  if (!raw || !host || raw === PLACEHOLDER_URL) return raw;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw;
  }
  const m = /^db\.([a-z0-9]{20})\.supabase\.co$/i.exec(u.hostname);
  if (!m) return raw;
  if (!u.username.includes('.')) u.username = `${u.username}.${m[1]}`;
  u.hostname = host;
  u.port = '6543';
  u.searchParams.set('pgbouncer', 'true');
  if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '1');
  if (!u.searchParams.has('sslmode')) u.searchParams.set('sslmode', 'require');
  return u.toString();
}

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    // A placeholder URL keeps construction from throwing when the app runs in
    // database-free "live" mode (no DATABASE_URL). Queries are never issued in
    // that mode; if one is, it fails gracefully behind a safe() wrapper.
    datasources: {
      db: {
        url: withConnectTimeout(toSupabasePooler(process.env.DATABASE_URL || PLACEHOLDER_URL)),
      },
    },
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
