// Only the original Auto Connect project, never other configured databases.
const PROJECT_REF = 'yjiykkbgeycuemakandc';
const DIRECT = `db.${PROJECT_REF}.supabase.co`;
export const knownPoolers = [
  'aws-0-eu-west-1.pooler.supabase.com',
  'aws-1-eu-west-1.pooler.supabase.com',
];

export function withAutoConnectPooler(databaseUrl, hostname) {
  if (!databaseUrl || !knownPoolers.includes(hostname)) return databaseUrl;
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== DIRECT ||
      !url.username || !url.password || url.searchParams.has('host') ||
      url.searchParams.has('sslidentity') || url.searchParams.has('sslcert') ||
      url.searchParams.has('sslrootcert')) return databaseUrl;
  url.hostname = hostname;
  url.port = '6543';
  url.username += `.${PROJECT_REF}`;
  url.searchParams.set('sslmode', 'require');
  url.searchParams.set('sslaccept', 'strict');
  url.searchParams.set('pgbouncer', 'true');
  url.searchParams.set('connection_limit', '1');
  url.searchParams.set('connect_timeout', '4');
  return url.toString();
}
