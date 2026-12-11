/** Gallery-only lookup; independent of vehicle pricing and the legacy catalogue feed. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEDIA_HOSTS = new Set(['ci.encar.com', 'api.carapis.com', 'data.carapis.com', 'cdn.carapis.com']);
const DETAIL_HOST = 'https://data.carapis.com';
const cache = new Map<string, { until: number; value: DetailGallery }>();
const inflight = new Map<string, Promise<DetailGallery>>();
let retryAfter = 0;
const empty = () => ({ urls: [], encarId: null });
type DetailGallery = { urls: string[]; encarId: string | null };

function row(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function imageUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value || value.length > 2048) return null;
  try {
    const url = new URL(value, DETAIL_HOST);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !MEDIA_HOSTS.has(url.hostname)) return null;
    url.hash = '';
    if (url.hostname === 'ci.encar.com') {
      url.pathname = url.pathname.replace(/^\/carpicture\/(?=carpicture)/, '/');
      url.search = '';
      if (!/^\/carpicture\d+\/pic\d+\/\d{6,12}_\d+\.(?:jpe?g|webp)$/i.test(url.pathname)) return null;
    }
    return url;
  } catch { return null; }
}

export function parseCarapisGallery(payload: unknown, id: string): DetailGallery {
  const record = row(payload);
  if (record.id !== id || record.is_available === false || !Array.isArray(record.photos)) return empty();
  const sourceIsEncar = record.source_code === 'encar';
  const urls = new Set<string>();
  const encarIds = new Set<string>();
  for (const photo of record.photos) {
    const fields = row(photo);
    const original = imageUrl(fields.original_url);
    const hosted = imageUrl(typeof photo === 'string' ? photo : fields.url);
    for (const url of [original, hosted]) {
      if (sourceIsEncar && url?.hostname === 'ci.encar.com') {
        const sourceId = /\/pic\d+\/(\d{6,12})_/.exec(url.pathname)?.[1];
        if (sourceId) encarIds.add(sourceId);
      }
    }
    const image = hosted ?? original ?? imageUrl(fields.thumb_url);
    if (image) urls.add(image.href);
  }
  if (encarIds.size > 1) return empty();
  return { urls: [...urls], encarId: [...encarIds][0] ?? null };
}

async function lookup(id: string, apiKey: string): Promise<DetailGallery> {
  const response = await fetch(DETAIL_HOST + '/apix/api/vehicles/' + id + '/', {
    headers: { Accept: 'application/json', 'X-API-Key': apiKey },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(4500),
  });
  if (response.status === 429) retryAfter = Date.now() + 60_000;
  return response.ok ? parseCarapisGallery(await response.json(), id) : empty();
}

export function fetchCarapisGallery(id: string): Promise<DetailGallery> {
  const apiKey = process.env.CARAPIS_API_KEY;
  if (!apiKey || !UUID.test(id)) return Promise.resolve(empty());
  const cached = cache.get(id);
  if (cached && cached.until > Date.now()) return Promise.resolve(cached.value);
  if (retryAfter > Date.now()) return Promise.resolve(empty());
  const pending = inflight.get(id);
  if (pending) return pending;
  const task = lookup(id, apiKey).catch(empty).then((value) => {
    if (cache.size >= 256) cache.delete(cache.keys().next().value!);
    cache.set(id, { until: Date.now() + (value.urls.length ? 300_000 : 30_000), value });
    return value;
  }).finally(() => inflight.delete(id));
  inflight.set(id, task);
  return task;
}
