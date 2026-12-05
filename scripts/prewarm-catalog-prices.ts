import { gzipSync } from 'node:zlib';
import { carapisProvider } from '../src/lib/providers/carapis';
import { buildPriceSanityFilter } from '../src/lib/vehicles/price-sanity';
import { isListableVehicle } from '../src/lib/vehicles/listable';
import { toVehicle } from '../src/lib/catalog/live';
import { encarCarIdFromUrl } from '../src/lib/vehicles/encar';
import type { Vehicle } from '../src/types/vehicle';
import { readPriorCatalogue } from '../src/lib/catalog/catalog-warmup.mjs';

// Check one actual listed vehicle, without logging or persisting its quotation.
async function verifyEditorQuote(items: Vehicle[], token: string | undefined) {
  if (!token) return;
  const id = items.flatMap(v => v.images.map(i => encarCarIdFromUrl(i.url))).find(Boolean);
  if (!id) return;
  try {
    const r = await fetch('https://yjiykkbgeycuemakandc.supabase.co/functions/v1/auto-connect-pricing-gateway', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'encar-quote', id }), redirect: 'error', signal: AbortSignal.timeout(17_000),
    });
    if (r.ok && Number.isSafeInteger((await r.json()).krw)) console.log('An original Encar quotation was verified.');
  } catch { /* A quote-provider outage must never stop catalogue deployment. */ }
}

async function warm() {
  const token = process.env.VERCEL_OIDC_TOKEN;
  if (process.env.VERCEL_ENV !== 'production') return;
  if (token) {
    const limit = Number(process.env.CATALOG_LIVE_LIMIT ?? 40);
    const source = process.env.CARAPIS_SOURCE_CODE ?? 'encar';
    try {
      const at = Date.now();
      const pvs = await Promise.race([
        carapisProvider.fetchInventory({ limit }),
        new Promise<never>((_, reject) => {
          const t = setTimeout(() => reject(new Error('catalogue warm-up timed out')), 16_000);
          t.unref();
        }),
      ]);
      const listable = pvs.map(toVehicle).filter((v) => isListableVehicle({ year: v.year, price: v.price }));
      const items = listable.filter(buildPriceSanityFilter(listable));
      if (items.length) {
        const quotes = Object.fromEntries(pvs.map(v => [v.ref, {
          krw: v.priceKrw > 0 ? v.priceKrw : null, usd: v.sourcePriceUsd ?? null,
        }]));
        const ttl = Number(process.env.CATALOG_LIVE_TTL_MS ?? 1_800_000);
        const expiry = Math.min(2 * (Number.isFinite(ttl) && ttl > 0 ? ttl : 1_800_000), 86_400_000);
        const data = gzipSync(JSON.stringify({ items, quotes })).toString('base64');
        const result = await fetch('https://yjiykkbgeycuemakandc.supabase.co/functions/v1/auto-connect-pricing-gateway', {
          method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ op: 'save-snapshot', key: `carapis:v2:${source}:${limit}`, at, expiresAt: at + expiry, data }),
          redirect: 'error', signal: AbortSignal.timeout(7500),
        });
        if (result.ok) {
          console.log('Catalogue warmed from the existing provider before deployment.');
          await verifyEditorQuote(items, token);
          return;
        }
      }
    } catch { /* No key, URL, or quote is written to logs. */ }
  }
  const prior = await readPriorCatalogue(token, process.env.VERCEL_AUTOMATION_BYPASS_SECRET);
  if (prior) {
    console.log('Previous production catalogue verified as a bounded backup.');
    await verifyEditorQuote(prior.items, token);
    return;
  }
  console.error('Production pricing release blocked: neither the source nor the backup catalogue is reachable.');
  process.exitCode = 1;
}
void warm();
