/**
 * ENCAR API provider (api.encar-api.com) — primary vehicle source when
 * ENCAR_API_KEY is set. Server-only; the key never reaches the browser.
 *
 * Documented contract:
 *   GET /cars?page=0&count=500   page is zero-based, count ≤ 500
 *        → { total, page, count, results[] }
 *   GET /car?id=…                404 SOLD_OR_REMOVED → vehicle unavailable
 *   auth: x-api-key header · 100 requests/day, reset 00:00 UTC
 *   Price is in units of 10,000 KRW; EUR = Price × 6.7
 *   Year = YYYYMM, FormYear = production year; render the `en` block
 *   Photo / Photos[] are relative paths on the image host (append 001.jpg)
 *
 * Caching & quota:
 *   - Results go through the Next.js data cache (unstable_cache), keyed by the
 *     current 10-minute slot: one copy shared by every Vercel instance,
 *     identical calls deduplicated, never served after its slot. Nothing is
 *     written to our database or disk.
 *   - X-RateLimit-Remaining is tracked; below ENCAR_API_RESERVE we stop
 *     calling until the documented midnight-UTC reset (429 does the same).
 *   - Single-car lookups (deep links) only while ≥ ENCAR_API_DETAIL_MIN_REMAINING
 *     requests are left, so crawlers cannot starve the listing refresh.
 */
import type { BodyType, DriveType, FuelType, Transmission } from '@/types/vehicle';
import type { FetchOptions, ProviderVehicle, VehicleProvider } from '@/lib/providers/types';
import { unstable_cache } from 'next/cache';
import { applyMarketplaceMarkup } from '@/lib/pricing/marketplace';
import { reserveUpstreamRequest } from '@/lib/quota';

if (typeof window !== 'undefined') {
  throw new Error('The ENCAR API provider must never be imported on the client.');
}

const MAX_CACHE_SECONDS = 600; // licence: server-side cache at most 10 minutes

export const ENCAR_API_CONFIG = {
  apiKey: process.env.ENCAR_API_KEY ?? '',
  baseUrl: (process.env.ENCAR_API_BASE_URL ?? 'https://api.encar-api.com/api').replace(/\/$/, ''),
  imageHost: (process.env.ENCAR_API_IMAGE_HOST ?? 'https://ci.encar.com').replace(/\/$/, ''),
  eurPerPriceUnit: Number(process.env.ENCAR_API_EUR_PER_UNIT ?? 6.7),
  pageCount: Math.min(Number(process.env.ENCAR_API_PAGE_COUNT ?? 500), 500),
  pages: Math.max(1, Number(process.env.ENCAR_API_PAGES ?? 1)),
  cacheSeconds: Math.min(Number(process.env.ENCAR_API_CACHE_SECONDS ?? MAX_CACHE_SECONDS), MAX_CACHE_SECONDS),
  dailyLimit: Math.min(100, Math.max(1, Number(process.env.ENCAR_API_DAILY_LIMIT) || 100)),
  reserve: Number(process.env.ENCAR_API_RESERVE ?? 5),
  detailMinRemaining: Number(process.env.ENCAR_API_DETAIL_MIN_REMAINING ?? 40),
  photosEnabled: process.env.ENCAR_API_PHOTOS !== 'false',
  timeoutMs: Number(process.env.ENCAR_API_TIMEOUT_MS ?? 15000),
  keyExpires: '2027-01-01',
} as const;

export function isEncarApiEnabled(): boolean {
  return Boolean(ENCAR_API_CONFIG.apiKey) && process.env.ENCAR_API_ENABLED !== 'false';
}

export class EncarApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'EncarApiError';
  }
}

/* ── Quota tracking (from the API's own headers) ─────────────────────────── */

let remaining: number | null = null;
let blockedUntil = 0;

function nextUtcMidnight(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

function noteHeaders(res: Response): void {
  const r = Number(res.headers.get('x-ratelimit-remaining'));
  if (Number.isFinite(r) && res.headers.has('x-ratelimit-remaining')) remaining = r;
  if (remaining !== null && remaining <= ENCAR_API_CONFIG.reserve) blockedUntil = nextUtcMidnight();
}

export function encarApiQuotaState() {
  return { remaining, blockedUntil, limit: ENCAR_API_CONFIG.dailyLimit };
}

/* ── HTTP ────────────────────────────────────────────────────────────────── */

async function getJson<T>(path: string, params: Record<string, string | number>): Promise<T> {
  if (!ENCAR_API_CONFIG.apiKey) throw new EncarApiError('ENCAR_API_KEY is not set', 401);
  if (Date.now() < blockedUntil) throw new EncarApiError('ENCAR API daily allowance reserved/used', 429);
  await reserveUpstreamRequest('encar-api', ENCAR_API_CONFIG.dailyLimit);

  const url = new URL(`${ENCAR_API_CONFIG.baseUrl}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENCAR_API_CONFIG.timeoutMs);
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      headers: { 'x-api-key': ENCAR_API_CONFIG.apiKey, Accept: 'application/json' },
      cache: 'no-store', // caching happens one level up (shared, ≤ 10 min)
      signal: controller.signal,
    });
  } catch (err) {
    throw new EncarApiError(`ENCAR API unreachable: ${err instanceof Error ? err.message : 'network'}`, 503);
  } finally {
    clearTimeout(timer);
  }
  noteHeaders(res);
  if (res.status === 429) {
    blockedUntil = nextUtcMidnight();
    throw new EncarApiError('ENCAR API daily allowance spent', 429);
  }
  if (!res.ok) {
    let code = '';
    try {
      const body = (await res.json()) as { code?: string; error?: string };
      code = body.code ?? body.error ?? '';
    } catch {
      /* non-JSON error */
    }
    throw new EncarApiError(`ENCAR API ${res.status}${code ? ` ${code}` : ''}`, res.status);
  }
  return (await res.json()) as T;
}

/* ── Raw shapes (read tolerantly) ────────────────────────────────────────── */

type Lang = {
  manufacturer?: string;
  modelGroup?: string;
  model?: string;
  badge?: string;
  fuelType?: string;
  transmission?: string;
  color?: string;
  bodyType?: string;
};

export interface RawEncarCar {
  Id?: string | number;
  Manufacturer?: string;
  Model?: string;
  Badge?: string;
  Price?: number;
  Year?: number | string;
  FormYear?: number | string;
  Mileage?: number;
  FuelType?: string;
  Transmission?: string;
  Color?: string;
  Photo?: string;
  Photos?: (string | { location?: string; path?: string })[];
  powerPs?: number;
  powerKw?: number;
  en?: Lang;
  details?: { seats?: number; transmission?: string; color?: string; bodyType?: string };
}

interface RawList {
  total?: number;
  page?: number;
  count?: number;
  results?: RawEncarCar[];
}

/* ── Mapping ─────────────────────────────────────────────────────────────── */

const k = (v: unknown) => String(v ?? '').trim().toLowerCase();

function fuel(v: unknown): FuelType {
  const s = k(v);
  if (/diesel|디젤/.test(s)) return 'DIESEL';
  if (/plug/.test(s)) return 'PLUG_IN_HYBRID';
  if (/hybrid|하이브리드/.test(s)) return 'HYBRID';
  if (/electric|전기/.test(s)) return 'ELECTRIC';
  if (/lpg|가스/.test(s)) return 'LPG';
  return 'BENZINE';
}

function transmission(v: unknown): Transmission {
  const s = k(v);
  if (/cvt/.test(s)) return 'CVT';
  if (/dct|dual|dsg/.test(s)) return 'DUAL_CLUTCH';
  if (/manual|수동/.test(s)) return 'MANUAL';
  return 'AUTOMATIC';
}

function body(v: unknown): BodyType {
  const s = k(v);
  if (/suv/.test(s)) return 'SUV';
  if (/hatch/.test(s)) return 'HATCHBACK';
  if (/coupe|쿠페/.test(s)) return 'COUPE';
  if (/wagon|estate/.test(s)) return 'WAGON';
  if (/\brv\b|van|mpv/.test(s)) return 'VAN';
  if (/pickup|truck/.test(s)) return 'PICKUP';
  if (/convert|cabrio/.test(s)) return 'CONVERTIBLE';
  return 'SEDAN';
}

function drive(v: unknown): DriveType {
  const s = k(v);
  if (/awd|4matic|xdrive|quattro|all.?wheel/.test(s)) return 'AWD';
  if (/4wd|4x4/.test(s)) return 'FOUR_WD';
  return 'FWD';
}

const COLORS: [RegExp, string][] = [
  [/white|pearl/, 'E bardhë'],
  [/black/, 'E zezë'],
  [/silver/, 'Argjend'],
  [/gr[ae]y/, 'Gri'],
  [/navy/, 'Blu e errët'],
  [/blue/, 'Blu'],
  [/red/, 'E kuqe'],
  [/green/, 'Jeshile'],
  [/brown/, 'Kafe'],
  [/beige/, 'Bezhë'],
  [/gold/, 'Ari'],
];
function color(v: unknown): string {
  const s = k(v);
  if (!s) return 'E papërcaktuar';
  for (const [re, label] of COLORS) if (re.test(s)) return label;
  return String(v);
}

/** Relative photo path → absolute URL on the image host. A path without a file
 * name is a stem: append "001.jpg" (documented). */
export function photoUrl(path: string): string {
  const p = path.trim();
  if (!p) return '';
  if (/^https?:\/\//i.test(p)) return p;
  const withFile = /\.(jpe?g|png|webp)$/i.test(p) ? p : `${p}001.jpg`;
  return `${ENCAR_API_CONFIG.imageHost}${withFile.startsWith('/') ? '' : '/'}${withFile}`;
}

function photos(raw: RawEncarCar): string[] {
  if (!ENCAR_API_CONFIG.photosEnabled) return [];
  const out: string[] = [];
  for (const p of raw.Photos ?? []) {
    const path = typeof p === 'string' ? p : (p.location ?? p.path ?? '');
    const url = photoUrl(path);
    if (url) out.push(url);
  }
  if (!out.length && raw.Photo) out.push(photoUrl(raw.Photo));
  return [...new Set(out)];
}

/** Base EUR (before markup) from the API's Price (10,000 KRW units). */
export function encarBaseEur(price: number): number {
  return Number.isFinite(price) && price > 0 ? Math.round(price * ENCAR_API_CONFIG.eurPerPriceUnit) : 0;
}

function productionYear(raw: RawEncarCar): number {
  const fy = Number(String(raw.FormYear ?? '').slice(0, 4));
  if (fy > 1900) return fy;
  const ym = Number(String(raw.Year ?? '').slice(0, 4)); // YYYYMM
  return ym > 1900 ? ym : 0;
}

export function mapEncarCar(raw: RawEncarCar): ProviderVehicle | null {
  const id = raw.Id != null ? String(raw.Id) : '';
  const en = raw.en ?? {};
  const brand = en.manufacturer?.trim() || raw.Manufacturer?.trim() || '';
  const model = en.modelGroup?.trim() || en.model?.trim() || raw.Model?.trim() || '';
  const baseEur = encarBaseEur(Number(raw.Price));
  const year = productionYear(raw);
  if (!id || !brand || !model || !baseEur || !year) return null;

  const variant = en.badge?.trim() || (en.model && en.model !== model ? en.model.trim() : undefined);
  const trans = en.transmission ?? raw.details?.transmission ?? raw.Transmission;
  const bodyRaw = en.bodyType ?? raw.details?.bodyType ?? '';
  const hp = raw.powerPs ? Math.round(raw.powerPs * 0.98632) : undefined;

  return {
    ref: id,
    vin: `ENCAR-${id}`,
    brand,
    model,
    variant: variant || undefined,
    year,
    mileageKm: Number(raw.Mileage) || 0,
    fuel: fuel(en.fuelType ?? raw.FuelType),
    transmission: transmission(trans),
    drive: drive(`${variant ?? ''} ${model}`),
    bodyType: body(bodyRaw || `${model} ${variant ?? ''}`),
    engineLabel: variant || model,
    horsepower: hp,
    exteriorColor: color(en.color ?? raw.details?.color ?? raw.Color),
    seats: raw.details?.seats || undefined,
    priceKrw: Math.round(Number(raw.Price) * 10_000),
    baseEur,
    priceEur: applyMarketplaceMarkup(baseEur),
    imageUrls: photos(raw),
    equipment: [],
  };
}

/* ── Shared ≤10-minute cache ─────────────────────────────────────────────── */

/** Current 10-minute slot. Part of every cache key, so an entry is never served
 * after its slot ends — not even as a stale-while-revalidate response. */
function slot(now = Date.now()): string {
  return String(Math.floor(now / (ENCAR_API_CONFIG.cacheSeconds * 1000)));
}

/** Next.js data cache: one copy shared by all Vercel instances, concurrent
 * identical calls deduplicated. Falls back to a direct call outside Next. */
function shared<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    try {
      const cached = unstable_cache(fn, ['encar-api', name, slot()], {
        revalidate: ENCAR_API_CONFIG.cacheSeconds,
        tags: ['encar-api'],
      });
      return await cached(...args);
    } catch (err) {
      if (err instanceof Error && /incrementalCache missing/i.test(err.message)) return fn(...args);
      throw err;
    }
  };
}

/* ── Public API ──────────────────────────────────────────────────────────── */

const listingPage = shared('cars', async (page: number) => {
  const data = await getJson<RawList>('/cars', { page, count: ENCAR_API_CONFIG.pageCount });
  const cars = (data.results ?? []).map(mapEncarCar).filter((v): v is ProviderVehicle => v !== null);
  return { total: Number(data.total) || cars.length, cars };
});

export function fetchEncarListing(page = 0): Promise<{ total: number; cars: ProviderVehicle[] }> {
  return listingPage(page);
}

const carById = shared('car', async (id: string) => {
  try {
    const raw = await getJson<RawEncarCar | { result?: RawEncarCar; car?: RawEncarCar }>('/car', { id });
    const car = (raw as { result?: RawEncarCar }).result ?? (raw as { car?: RawEncarCar }).car ?? (raw as RawEncarCar);
    return mapEncarCar(car);
  } catch (err) {
    if (err instanceof EncarApiError && err.status === 404) return null; // SOLD_OR_REMOVED
    throw err;
  }
});

/** One vehicle by ENCAR id. Returns null when it is sold/removed (404) or when
 * the daily allowance is too low to spend on single-car lookups. */
export async function fetchEncarCar(id: string): Promise<ProviderVehicle | null> {
  if (!/^\d+$/.test(id)) return null;
  if (remaining !== null && remaining < ENCAR_API_CONFIG.detailMinRemaining) return null;
  return carById(id);
}

export const encarApiProvider: VehicleProvider = {
  id: 'encar-api',
  displayName: 'ENCAR API',
  async fetchInventory(options: FetchOptions = {}) {
    const out: ProviderVehicle[] = [];
    for (let page = 0; page < ENCAR_API_CONFIG.pages; page++) {
      const { total, cars } = await fetchEncarListing(page);
      out.push(...cars);
      if ((page + 1) * ENCAR_API_CONFIG.pageCount >= total) break;
      if (options.limit && out.length >= options.limit) break;
    }
    return options.limit ? out.slice(0, options.limit) : out;
  },
};

/** Days until the free key expires (admin warning). */
export function encarApiKeyDaysLeft(now = new Date()): number {
  return Math.ceil((Date.parse(`${ENCAR_API_CONFIG.keyExpires}T00:00:00Z`) - now.getTime()) / 86_400_000);
}
