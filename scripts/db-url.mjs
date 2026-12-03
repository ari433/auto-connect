// Prints the DATABASE_URL to use for Prisma CLI (migrations) on hosts without
// IPv6. Supabase's direct host (db.<ref>.supabase.co) is IPv6-only; Vercel and
// most CI runners are IPv4-only. When SUPABASE_POOLER_HOST is set, rewrite the
// direct URL to the Supavisor *session* pooler (port 5432), which supports the
// prepared statements and advisory locks `prisma migrate` needs.
// The password is carried over untouched and never printed anywhere else.
export function toSupabasePooler(raw, mode = 'session') {
  const host = process.env.SUPABASE_POOLER_HOST?.trim();
  if (!raw || !host) return raw;
  let u;
  try { u = new URL(raw); } catch { return raw; }
  const m = /^db\.([a-z0-9]{20})\.supabase\.co$/i.exec(u.hostname);
  if (!m) return raw; // already a pooler URL or not Supabase — leave as is
  const ref = m[1];
  if (!u.username.includes('.')) u.username = `${u.username}.${ref}`;
  u.hostname = host;
  if (mode === 'transaction') {
    u.port = '6543';
    u.searchParams.set('pgbouncer', 'true');
    if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '1');
  } else {
    u.port = '5432';
  }
  if (!u.searchParams.has('sslmode')) u.searchParams.set('sslmode', 'require');
  return u.toString();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(toSupabasePooler(process.env.DATABASE_URL ?? '', 'session') ?? '');
}
