import { writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { knownPoolers, withAutoConnectPooler } from '../src/lib/supabase-pooler.mjs';

const databaseUrl = process.env.DATABASE_URL;
if (!process.env.ADMIN_TOKEN) {
  console.error('Production pricing release blocked: database or admin configuration is missing.');
  process.exit(1);
}

async function verify(url) {
  const client = new PrismaClient({ datasources: { db: { url } } });
  let timeout;
  try {
    await Promise.race([
      Promise.all([
        client.catalogPriceOverride.findFirst({ select: { sourceRef: true } }),
        client.catalogSnapshot.findFirst({ select: { key: true } }),
        client.vehicle.findFirst({ select: { effectivePrice: true, sourcePriceUsd: true } }),
      ]),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('timeout')), 5500); }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
    await client.$disconnect().catch(() => undefined);
  }
}

// The original direct endpoint can be IPv6-only. Validate a tenant-specific
// connection through the vendor's regional IPv4 pooler before activating it.
// Only the working hostname (not the password or URI) is bundled at build time.
const plans = [];
for (const hostname of knownPoolers) {
  const url = withAutoConnectPooler(databaseUrl, hostname);
  if (url !== databaseUrl) plans.push({ hostname, url });
}
if (databaseUrl) plans.push({ hostname: null, url: databaseUrl });
for (const { hostname, url } of plans) {
  if (await verify(url)) {
    writeFileSync(new URL('../src/lib/pricing-db-route.json', import.meta.url), JSON.stringify({ hostname, workload: false }) + '\n');
    console.log('The existing pricing database is reachable and ready.');
    process.exit(0);
  }
}
const workloadToken = process.env.VERCEL_OIDC_TOKEN;
if (workloadToken) {
  try {
    const r = await fetch('https://yjiykkbgeycuemakandc.supabase.co/functions/v1/auto-connect-pricing-gateway', {
      method: 'POST', headers: { authorization: `Bearer ${workloadToken}`,
        'content-type': 'application/json' }, body: JSON.stringify({ op: 'health' }), signal: AbortSignal.timeout(8500),
    });
    if (r.status === 204) {
      writeFileSync(new URL('../src/lib/pricing-db-route.json', import.meta.url),
        JSON.stringify({ hostname: null, workload: true }) + '\n');
      console.log('The existing pricing database is reachable via Vercel workload authentication.');
      process.exit(0);
    }
  } catch { /* Preserve the current production deployment. */ }
}
console.error('Production pricing release blocked: the existing pricing database could not be verified.');
process.exitCode = 1;
