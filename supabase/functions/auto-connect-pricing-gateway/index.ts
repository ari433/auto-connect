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

async function rest(path: string, params?: Record<string, string>, body?: unknown) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) throw new Error('storage unavailable');
  const url = new URL(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${path}`);
  url.search = new URLSearchParams(params).toString();
  const r = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(4800),
  });
  if (!r.ok) throw new Error('storage unavailable');
  return r;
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
