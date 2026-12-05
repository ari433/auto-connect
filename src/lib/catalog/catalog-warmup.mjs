// Bounded transition fallback from this project's previously verified
// production deployment. Never forward credentials to a redirect or include
// confidential supplier amounts; manual prices are overlaid by the new app.
const PRIOR = 'https://auto-connect-gmkxbg6ut-ari8.vercel.app/api/vehicles';

export async function readPriorCatalogue(oidc, bypass) {
  if (!oidc && !bypass) return null;
  const headers = { accept: 'application/json' };
  if (bypass) headers['x-vercel-protection-bypass'] = bypass;
  if (oidc) headers['x-vercel-trusted-oidc-idp-token'] = oidc;
  async function read(page) {
    const url = new URL(PRIOR);
    url.search = new URLSearchParams({ page: String(page), pageSize: '48', sort: 'newest' }).toString();
    const r = await fetch(url, { headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6500) });
    if (!r.ok || r.headers.get('x-catalog-revision') !== 'shared-v1') throw new Error('prior deployment unavailable');
    const body = await r.json();
    if (body.page !== page || !Array.isArray(body.items)) throw new Error('invalid prior catalogue page');
    return body;
  }
  try {
    const at = Date.now();
    const first = await read(1);
    if (!Number.isInteger(first.totalPages) || first.totalPages < 1 || first.totalPages > 15 ||
        !Number.isInteger(first.total) || first.total < 20) return null;
    const rest = await Promise.all(Array.from({ length: first.totalPages - 1 }, (_, i) => read(i + 2)));
    if (rest.some((page) => page.total !== first.total)) return null;
    const items = [first, ...rest].flatMap((p) => p.items);
    if (new Set(items.map((v) => v.id)).size !== first.total || items.length !== first.total ||
        items.some((v) => typeof v.id !== 'string' || typeof v.slug !== 'string' ||
          !Number.isFinite(v.price) || v.price <= 0 || v.status !== 'AVAILABLE' ||
          'sourcePriceKrw' in v || 'sourcePriceUsd' in v || 'landedCostEur' in v)) return null;
    return { at, items, quotes: {}, bridge: true };
  } catch {
    return null;
  }
}
