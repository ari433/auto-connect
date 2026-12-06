import { listingPhotoUrls } from './encar-photos.ts';
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5.10.0';
const issuer = 'https://oidc.vercel.com';
const team = 'ari8';
const audience = 'https://vercel.com/ari8';
const owner = 'team_4AnvCMRRNgxv4gPxpbCQ2t44';
const valid = [issuer + '/' + team, issuer].map((i) => ({
  issuer: i, keys: createRemoteJWKSet(new URL(i + '/.well-known/jwks'), { timeoutDuration: 3000 })
}));
const output = (status: number) => new Response(null, {status, headers:{'Cache-Control':'no-store'}});
async function verify(token: string) {
  for (const entry of valid) {
    try {
      const { payload } = await jwtVerify(token, entry.keys, {
        issuer: entry.issuer, audience, algorithms: ['RS256'],
        requiredClaims: ['sub','iat','exp'], maxTokenAge: '60 minutes',
      });
      const e = payload.environment;
      if ((e === 'production' || e === 'preview') &&
          payload.sub === `owner:${team}:project:auto-connect:environment:${e}` &&
          payload.owner === team && payload.owner_id === owner &&
          payload.project === 'auto-connect' && typeof payload.project_id === 'string') return payload;
    } catch { /* Other configured issuer, expired token, or invalid token. */ }
  }
  return null;
}
const SNAPSHOT = /^carapis:v2:[a-z0-9_-]{0,40}:[0-9]{1,7}$/;
const BRIDGE = 'carapis:release-bridge-v1';
const REF = /^[A-Za-z0-9_-]{1,180}$/;

function json(value: unknown) {
  return Response.json(value, { headers: { 'Cache-Control': 'no-store' } });
}

async function rest(path: string, params?: Record<string, string>, body?: unknown, method?: string) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) throw new Error('storage unavailable');
  const url = new URL(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${path}`);
  url.search = new URLSearchParams(params).toString();
  const r = await fetch(url, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(4800),
  });
  if (!r.ok) throw new Error('storage unavailable');
  return r;
}

type Quote = { krw: number; available: boolean | null };
const quoteCache = new Map<string, { expiresAt: number; quote: Quote }>();
const quoteInflight = new Map<string, Promise<Quote | null>>();

async function fetchEncarQuote(id: string): Promise<Quote | null> {
  const key = await (await rest('rpc/ac_encar_quote_key', undefined, {})).json();
  if (typeof key !== 'string' || !key) return null;
  const url = new URL('https://api.encar-api.com/api/car');
  url.searchParams.set('id', id);
  let r: Response;
  try {
    r = await fetch(url, {
      headers: { 'x-api-key': key, accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(12_000),
    });
  } catch (error) {
    console.warn('[encar quote] provider request did not complete', error instanceof Error ? error.name : 'Error');
    return null;
  }
  if (!r.ok) {
    console.warn('[encar quote] provider rejected request', r.status);
    return null;
  }
  const data = await r.json();
  const row = data.car ?? data.data ?? data;
  const units = Number(row.Price);
  if (String(row.Id ?? row.id) !== id || !Number.isSafeInteger(units) || units <= 0 ||
      units > 1_000_000) {
    console.warn('[encar quote] provider response did not contain a matching price');
    return null;
  }
  const quote = { krw: units * 10_000, available: typeof row.available === 'boolean' ? row.available : null };
  // Provider terms permit a short-lived cache only; quotes are not persisted.
  const now = Date.now();
  for (const [ref, entry] of quoteCache) if (entry.expiresAt <= now) quoteCache.delete(ref);
  quoteCache.set(id, { expiresAt: now + 240_000, quote });
  const finished = new Date(now).toISOString();
  // Verify a real response without storing the vehicle, quote, or credential.
  await rest('EncarQuoteBudget', { day: 'eq.' + finished.slice(0, 10) }, { lastSuccessAt: finished }, 'PATCH')
    .catch(() => undefined);
  return quote;
}

async function encarQuote(id: string) {
  const cached = quoteCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.quote;
  const pending = quoteInflight.get(id);
  if (pending) return pending;
  const request = fetchEncarQuote(id).finally(() => quoteInflight.delete(id));
  quoteInflight.set(id, request);
  return request;
}


const galleryCache = new Map<string, { until: number; urls: string[] }>();
const galleryInflight = new Map<string, Promise<string[] | null>>();

async function fetchEncarGallery(id: string): Promise<string[] | null> {
  const key = await (await rest('rpc/ac_encar_gallery_key', undefined, {})).json();
  if (typeof key !== 'string' || !key) return null;
  const url = new URL('https://api.encar-api.com/api/car');
  url.searchParams.set('id', id);
  const response = await fetch(url, {
    headers: { 'x-api-key': key, accept: 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    console.info('[encar gallery] upstream status', response.status);
    return response.status === 404 ? [] : null;
  }
  const photos = listingPhotoUrls(await response.json(), id);
  console.info('[encar gallery] source photos', photos.length);
  return photos;
}

async function encarGallery(id: string): Promise<string[] | null> {
  const now = Date.now();
  for (const [key, entry] of galleryCache) if (entry.until <= now) galleryCache.delete(key);
  const cached = galleryCache.get(id);
  if (cached) return cached.urls;
  const pending = galleryInflight.get(id);
  if (pending) return pending;
  const request = fetchEncarGallery(id).then((urls) => {
    if (urls) galleryCache.set(id, { until: Date.now() + 120_000, urls });
    return urls;
  }).catch(() => null).finally(() => galleryInflight.delete(id));
  galleryInflight.set(id, request);
  return request;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return output(405);
  const header = req.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ') || header.length > 6000) return output(401);
  const identity = await verify(header.slice(7));
  if (!identity) return output(401);
  try {
    const raw = await req.text();
    if (raw.length > 1_501_000) return output(413);
    const body = raw ? JSON.parse(raw) : { op: 'health' };
    if (!body || typeof body !== 'object') return output(400);
    if (body.op === 'health') {
      await Promise.all([
        rest('CatalogSnapshot', { select: 'key', limit: '0' }),
        rest('CatalogPriceOverride', { select: 'sourceRef', limit: '0' }),
      ]);
      return output(204);
    }
    if (identity.environment !== 'production') return output(403);

    if (body.op === 'encar-gallery') {
      if (typeof body.id !== 'string' || !/^\d{6,12}$/.test(body.id)) return output(400);
      const urls = await encarGallery(body.id);
      return urls ? json({ urls }) : output(503);
    }
    if (body.op === 'encar-quote') {
      if (typeof body.id !== 'string' || !/^\d{6,12}$/.test(body.id)) return output(400);
      const quote = await encarQuote(body.id);
      return quote ? json(quote) : output(503);
    }
    if (body.op === 'overrides') {
      if (!Array.isArray(body.refs) || body.refs.length === 0 || body.refs.length > 150 ||
          !body.refs.every((r: unknown) => typeof r === 'string' && REF.test(r))) return output(400);
      const rows = await rest('CatalogPriceOverride', { select: 'sourceRef,price', sourceRef: `in.(${body.refs.join(',')})` });
      return json(await rows.json());
    }
    if (body.op === 'snapshot') {
      if (typeof body.key !== 'string' || !SNAPSHOT.test(body.key)) return output(400);
      const keys = body.allowBridge === true ? `${body.key},${BRIDGE}` : body.key;
      const rows = await (await rest('CatalogSnapshot', { select: 'key,capturedAt,data', key: `in.(${keys})`,
        expiresAt: 'gt.' + new Date().toISOString().slice(0, -1) })).json();
      const chosen = rows.find((row: { key: string }) => row.key === body.key) ??
        rows.find((row: { key: string }) => row.key === BRIDGE);
      return json(chosen ? { at: Date.parse(chosen.capturedAt + 'Z'), data: chosen.data, bridge: chosen.key === BRIDGE } : null);
    }
    if (body.op === 'save-snapshot') {
      if (typeof body.key !== 'string' || !SNAPSHOT.test(body.key) ||
          typeof body.data !== 'string' || !/^[a-z0-9+/]+={0,2}$/i.test(body.data) || body.data.length > 1_500_000 ||
          !Number.isSafeInteger(body.at) || !Number.isSafeInteger(body.expiresAt) ||
          body.at > Date.now() + 60_000 || body.expiresAt <= Date.now() ||
          body.expiresAt <= body.at || body.expiresAt > body.at + 86_400_000) return output(400);
      await rest('rpc/ac_workload_save_snapshot', undefined, { p_key: body.key, p_at: new Date(body.at).toISOString(),
        p_expires: new Date(body.expiresAt).toISOString(), p_data: body.data });
      return output(204);
    }
    if (body.op === 'write-override') {
      if (typeof body.ref !== 'string' || !REF.test(body.ref) ||
          (body.price !== null && (!Number.isSafeInteger(body.price) || body.price <= 0 || body.price > 100_000_000))) return output(400);
      await rest('rpc/ac_workload_price_override', undefined, { p_ref: body.ref, p_price: body.price });
      return output(204);
    }
    return output(400);
  } catch {
    return output(503);
  }
});
