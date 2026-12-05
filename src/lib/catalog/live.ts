/**
 * Database-free catalogue.
 *
 * Reads inventory straight from the provider (Carapis) on the server, maps it to
 * the public `Vehicle` shape, and answers search / facet / detail queries fully
 * in memory. This lets the entire storefront run with ONLY a Carapis key — no
 * database, no sync. Results are cached briefly to protect the API quota.
 *
 * The exact same code path is exercised in offline dev (it serves the bundled
 * snapshot), so it is not untested when deployed with a real key.
 */
import { gzipSync, gunzipSync } from 'node:zlib';
import { unstable_cache } from 'next/cache';
import { after } from 'next/server';
import { headers } from 'next/headers';
import { readPriorCatalogue } from './catalog-warmup.mjs';
import { pricingViaWorkload } from '@/lib/pricing-workload';
import { readStoredSnapshot, saveStoredSnapshot } from './snapshot-store';
import { CatalogUnavailableError } from './unavailable';
import { readOverrides } from './overrides';
import type { Car, CarQuery } from '@/types/car';
import { carapisProvider, fetchVehicleDetail } from '@/lib/providers/carapis';
import { computePrice, getPricingConfig } from '@/lib/pricing/engine';
import { buildVehicleSlug, idFromSlug } from '@/lib/vehicles/slug';
import { isListableVehicle } from '@/lib/vehicles/listable';
import { buildPriceSanityFilter } from '@/lib/vehicles/price-sanity';
import { enrichVehicleDetail } from './enrich';
import {
  bodyTypeLabels,
  driveLabels,
  fuelLabels,
  transmissionLabels,
} from '@/lib/labels';
import type { ProviderVehicle } from '@/lib/providers/types';
import type {
  Facets,
  Vehicle,
  VehicleImage,
  VehicleListResult,
} from '@/types/vehicle';
import type { VehicleQuery } from '@/lib/search/query';

const configuredTtl = Number(process.env.CATALOG_LIVE_TTL_MS ?? 1_800_000);
const TTL_MS = Number.isFinite(configuredTtl) && configuredTtl > 0 ? configuredTtl : 1_800_000;
const REVALIDATE_SECONDS = Math.max(1, Math.ceil(TTL_MS / 1000));
const MAX_AGE_MS = 2 * REVALIDATE_SECONDS * 1000;
const LIVE_LIMIT = Number(process.env.CATALOG_LIVE_LIMIT ?? 40);
// Fixed epoch so per-item timestamps are stable across renders (order-based).
const EPOCH = Date.UTC(2026, 0, 1);

export function toVehicle(pv: ProviderVehicle, index: number): Vehicle {
  // Use the provider's EUR price directly when given (USD source), otherwise
  // run the KRW landed-cost pricing engine.
  const price = pv.priceEur ?? computePrice(pv.priceKrw, getPricingConfig()).price;
  const images: VehicleImage[] = pv.imageUrls.map((url, i) => ({
    url,
    alt: `${pv.brand} ${pv.model}${pv.variant ? ` ${pv.variant}` : ''} — foto ${i + 1}`,
  }));
  // Preserve provider order for "newest": earlier items look more recent.
  const ts = new Date(EPOCH - index * 60_000).toISOString();

  return {
    id: pv.ref,
    slug: buildVehicleSlug(pv),
    brand: pv.brand,
    model: pv.model,
    variant: pv.variant ?? null,
    year: pv.year,
    mileageKm: pv.mileageKm,
    fuel: pv.fuel,
    transmission: pv.transmission,
    drive: pv.drive,
    bodyType: pv.bodyType,
    engineLabel: pv.engineLabel,
    engineCc: pv.engineCc ?? null,
    horsepower: pv.horsepower ?? null,
    exteriorColor: pv.exteriorColor,
    interiorColor: pv.interiorColor ?? null,
    doors: pv.doors ?? null,
    seats: pv.seats ?? null,
    generation: pv.generation ?? null,
    ownerCount: pv.ownerCount ?? null,
    hasAccident: pv.hasAccident ?? null,
    inspectionPassed: pv.inspectionPassed ?? null,
    price,
    status: 'AVAILABLE',
    featured: pv.featured ?? false,
    images,
    equipment: pv.equipment,
    description: pv.conditionNotes || `${pv.brand} ${pv.model} ${pv.variant ?? ''}`.trim(),
    dealer: pv.dealer
      ? {
          name: pv.dealer.name ?? null,
          phone: pv.dealer.phone ?? null,
          location: pv.dealer.location ?? null,
        }
      : null,
    createdAt: ts,
    updatedAt: ts,
  };
}

type Quote = { krw: number | null; usd: number | null };
type Snapshot = { at: number; items: Vehicle[]; quotes: Record<string, Quote>; bridge?: boolean };
let cache: Snapshot | null = null;
let inflight: Promise<Snapshot> | null = null;
let persistedWorkloadAt = 0;
let priorCache: Snapshot | null = null;
let priorRetryAfter = 0;

// One catalogue snapshot shared by the storefront, filters and detail routes.
// /tmp was isolated per serverless instance: a cold function seeing a 429
// could otherwise report zero inventory while a warm function showed cars.
const readShared = unstable_cache(
  async (_source: string, limit: number) => {
    const at = Date.now();
    const pvs = await carapisProvider.fetchInventory({ limit });
    const listable = pvs.map(toVehicle).filter((v) => isListableVehicle({ year: v.year, price: v.price }));
    const items = listable.filter(buildPriceSanityFilter(listable));
    // A failed or empty refresh must never overwrite the last valid inventory.
    if (items.length === 0) throw new CatalogUnavailableError();
    // Stay well under the shared cache value limit for photo-heavy inventories.
    const quotes = Object.fromEntries(pvs.map((pv) => [pv.ref, {
      krw: pv.priceKrw > 0 ? pv.priceKrw : null,
      usd: pv.sourcePriceUsd ?? null,
    }]));
    const data = gzipSync(JSON.stringify({ items, quotes })).toString('base64');
    // Never let a keyless preview copy a bundled development fixture into the
    // shared production database. Production already disallows fake inventory.
    if (!pricingViaWorkload && (process.env.VERCEL_ENV === 'production' || process.env.CARAPIS_API_KEY)) {
      await saveStoredSnapshot(snapshotKey(_source, limit), at, at + Math.min(MAX_AGE_MS, 24 * 3600_000), data);
    }
    return { at, data };
  },
  ['auto-connect', 'carapis-catalogue-v2'],
  { revalidate: REVALIDATE_SECONDS },
);

function usable(s: Snapshot | null): s is Snapshot {
  return s !== null && Date.now() - s.at < MAX_AGE_MS;
}

const snapshotKey = (source: string, limit: number) => `carapis:v2:${source}:${limit}`;

function decodeSnapshot({ at, data, bridge }: { at: number; data: string; bridge?: boolean }): Snapshot {
  const body = JSON.parse(gunzipSync(Buffer.from(data, 'base64'), { maxOutputLength: 12_000_000 }).toString());
  if (!Array.isArray(body.items) || !body.items.length || !body.quotes || typeof body.quotes !== 'object') {
    throw new CatalogUnavailableError();
  }
  return { at, items: body.items, quotes: body.quotes, bridge };
}

async function fetchSnapshot(): Promise<Snapshot> {
  const source = process.env.CARAPIS_SOURCE_CODE ?? 'encar';
  const primary = readShared(source, LIVE_LIMIT)
    .then(async (data) => {
      const snapshot = decodeSnapshot(data);
      if (!usable(snapshot)) return null;
      if (!cache || snapshot.at >= cache.at) cache = snapshot;
      if (pricingViaWorkload && snapshot.at > persistedWorkloadAt) {
        await saveStoredSnapshot(snapshotKey(source, LIVE_LIMIT), snapshot.at,
          snapshot.at + Math.min(MAX_AGE_MS, 24 * 3600_000), data.data)
          .then(() => { persistedWorkloadAt = Math.max(persistedWorkloadAt, snapshot.at); })
          .catch(() => undefined);
      }
      return snapshot;
    })
    .catch(() => null);

  const fallback = await readStoredSnapshot(snapshotKey(source, LIVE_LIMIT), source === 'encar')
    .then((stored) => stored ? decodeSnapshot(stored) : null)
    .catch(() => null);

  if (usable(fallback)) {
    let t: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => { t = setTimeout(() => resolve(null), 2200); });
    const result = await Promise.race([primary, timeout]);
    clearTimeout(t);
    if (result && (fallback.bridge || result.at >= fallback.at)) return result;
    // Keep a cold refresh alive after responding; the temporary bridge is
    // never copied into process cache or extended by public traffic.
    after(() => primary.then(() => undefined));
    return fallback;
  }

  if (usable(priorCache) && Date.now() - priorCache.at < 180_000) return priorCache;
  const result = await primary;
  if (result) return result;
  if (usable(cache)) return cache;
  // A prior production deployment can also serve its own bounded, safe
  // catalogue during a provider outage. The platform only grants same-project
  // access; the auth token never leaves the exact Vercel deployment hostname.
  if (process.env.VERCEL_ENV === 'production' && source === 'encar' && Date.now() >= priorRetryAfter) {
    priorRetryAfter = Date.now() + 60_000;
    const oidc = process.env.VERCEL_OIDC_TOKEN ?? (await headers()).get('x-vercel-oidc-token');
    const prior = await readPriorCatalogue(oidc, process.env.VERCEL_AUTOMATION_BYPASS_SECRET);
    if (prior) {
      priorCache = prior;
      return prior;
    }
  }
  throw new CatalogUnavailableError();
}

async function loadSnapshot(): Promise<Snapshot> {
  if (cache && Date.now() - cache.at < REVALIDATE_SECONDS * 1000) return cache;
  if (inflight) return inflight;
  inflight = fetchSnapshot().finally(() => { inflight = null; });
  return inflight;
}

async function loadAll(): Promise<Vehicle[]> {
  const { items } = await loadSnapshot();
  const overrides = await readOverrides(items.map((v) => v.id));
  return items.map((v) => overrides.has(v.id) ? { ...v, price: overrides.get(v.id)! } : v);
}

/** Used by the authenticated panel only; never use this for a public response. */
export async function liveAdminVehicles() {
  const snapshot = await loadSnapshot();
  const overrides = await readOverrides(snapshot.items.map((v) => v.id));
  return snapshot.items.map((v) => ({
    id: v.id, slug: v.slug, brand: v.brand, model: v.model, variant: v.variant,
    year: v.year, mileageKm: v.mileageKm, images: v.images, price: v.price,
    priceOverride: overrides.get(v.id) ?? null, featured: v.featured, hidden: false,
    landedCostEur: null, sourcePriceKrw: snapshot.quotes[v.id]?.krw ?? null,
    sourcePriceUsd: snapshot.quotes[v.id]?.usd ?? null, liveOnly: true as const,
  }));
}

export async function legacyLive(query: CarQuery): Promise<Car[]> {
  const all = await loadAll();
  const matches = (value: string, input?: string) => !input || value.toLowerCase() === input.toLowerCase();
  return all.filter((v) =>
    matches(v.brand, query.brand) && matches(v.model, query.model) &&
    (query.yearMin == null || v.year >= query.yearMin) && (query.yearMax == null || v.year <= query.yearMax) &&
    (query.priceMin == null || v.price >= query.priceMin) && (query.priceMax == null || v.price <= query.priceMax)
  ).sort((a, b) => b.price - a.price)
    .slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 40))
    .map((v) => ({
      id: v.id, brand: v.brand, model: v.model, year: v.year, priceKRW: 0, priceEUR: v.price,
      mileageKm: v.mileageKm, fuel: fuelTypeLabel(v.fuel), transmission: transmissionLabels[v.transmission],
      color: v.exteriorColor, images: v.images.map((img) => img.url), addedAt: v.createdAt,
    }));
}

function fuelTypeLabel(fuel: Vehicle['fuel']): string { return fuelLabels[fuel]; }

/* ── In-memory query helpers ─────────────────────────────────────────────── */

function matches(v: Vehicle, q: VehicleQuery): boolean {
  if (q.brand.length && !q.brand.includes(v.brand)) return false;
  if (q.model.length && !q.model.includes(v.model)) return false;
  if (q.bodyType.length && !q.bodyType.includes(v.bodyType)) return false;
  if (q.fuel.length && !q.fuel.includes(v.fuel)) return false;
  if (q.transmission.length && !q.transmission.includes(v.transmission)) return false;
  if (q.drive.length && !q.drive.includes(v.drive)) return false;
  if (q.color.length && !q.color.includes(v.exteriorColor)) return false;
  if (q.engine && v.engineLabel !== q.engine) return false;
  if (q.featured && !v.featured) return false;
  if (q.minPrice != null && v.price < q.minPrice) return false;
  if (q.maxPrice != null && v.price > q.maxPrice) return false;
  if (q.minYear != null && v.year < q.minYear) return false;
  if (q.maxYear != null && v.year > q.maxYear) return false;
  if (q.minMileage != null && v.mileageKm < q.minMileage) return false;
  if (q.maxMileage != null && v.mileageKm > q.maxMileage) return false;
  if (q.minHp != null && (v.horsepower ?? 0) < q.minHp) return false;

  if (q.q) {
    const haystack = `${v.brand} ${v.model} ${v.variant ?? ''} ${v.engineLabel} ${v.exteriorColor} ${v.description}`.toLowerCase();
    const terms = q.q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.every((t) => haystack.includes(t))) return false;
  }
  return true;
}

function sortItems(items: Vehicle[], sort: VehicleQuery['sort']): Vehicle[] {
  const arr = [...items];
  switch (sort) {
    case 'price_asc':
      return arr.sort((a, b) => a.price - b.price);
    case 'price_desc':
      return arr.sort((a, b) => b.price - a.price);
    case 'mileage_asc':
      return arr.sort((a, b) => a.mileageKm - b.mileageKm);
    case 'year_desc':
      return arr.sort((a, b) => b.year - a.year || b.createdAt.localeCompare(a.createdAt));
    case 'newest':
    default:
      return arr.sort(
        (a, b) =>
          Number(b.featured) - Number(a.featured) ||
          b.createdAt.localeCompare(a.createdAt),
      );
  }
}

export async function searchLive(query: VehicleQuery): Promise<VehicleListResult> {
  const all = await loadAll();
  const filtered = sortItems(all.filter((v) => matches(v, query)), query.sort);
  const total = filtered.length;
  const start = (query.page - 1) * query.pageSize;
  const items = filtered.slice(start, start + query.pageSize);
  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

function bucket<T extends string>(
  values: T[],
  label: (v: T) => string,
): { value: string; label: string; count: number }[] {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()]
    .map(([value, count]) => ({ value, label: label(value), count }))
    .sort((a, b) => b.count - a.count);
}

export async function facetsLive(): Promise<Facets> {
  const all = await loadAll();
  const prices = all.map((v) => v.price);
  const years = all.map((v) => v.year);
  return {
    brands: bucket(
      all.map((v) => v.brand),
      (b) => b,
    ).sort((a, b) => a.label.localeCompare(b.label)),
    bodyTypes: bucket(all.map((v) => v.bodyType), (b) => bodyTypeLabels[b]),
    fuels: bucket(all.map((v) => v.fuel), (f) => fuelLabels[f]),
    transmissions: bucket(all.map((v) => v.transmission), (t) => transmissionLabels[t]),
    drives: bucket(all.map((v) => v.drive), (d) => driveLabels[d]),
    colors: bucket(all.map((v) => v.exteriorColor), (c) => c).sort((a, b) =>
      a.label.localeCompare(b.label),
    ),
    priceRange: { min: prices.length ? Math.min(...prices) : 0, max: prices.length ? Math.max(...prices) : 0 },
    yearRange: {
      min: years.length ? Math.min(...years) : 2015,
      max: years.length ? Math.max(...years) : new Date().getFullYear(),
    },
  };
}

export async function featuredLive(limit = 6): Promise<Vehicle[]> {
  const all = await loadAll();
  const featured = all.filter((v) => v.featured);
  return (featured.length ? featured : all).slice(0, limit);
}

export async function latestLive(limit = 8): Promise<Vehicle[]> {
  const all = await loadAll();
  return sortItems(all, 'newest').slice(0, limit);
}

export async function bySlugLive(slug: string): Promise<Vehicle | null> {
  const id = idFromSlug(slug);

  // Base vehicle from the already-loaded listing — fast, no network. The shared
  // enricher fills in full specs with a bounded, cached upstream call.
  const all = await loadAll();
  const base = id ? all.find((v) => v.id === id) : all.find((v) => v.slug === slug);
  if (base) return enrichVehicleDetail(base);

  // Deep link to a vehicle outside the live window: fetch it by id directly.
  if (id) {
    const detail = await fetchVehicleDetail(id);
    if (!detail) return null;
    const overrides = await readOverrides([id]);
    const vehicle = toVehicle(detail, 0);
    return { ...vehicle, price: overrides.get(id) ?? vehicle.price, slug };
  }
  return null;
}

export async function relatedLive(vehicle: Vehicle, limit = 3): Promise<Vehicle[]> {
  // Use only the already-loaded listing so the detail page never blocks on a
  // fresh full fetch. If the cache is cold, simply show none.
  const all = usable(cache) ? await loadAll() : [];
  const related = all.filter(
    (v) => v.id !== vehicle.id && (v.bodyType === vehicle.bodyType || v.brand === vehicle.brand),
  );
  return (related.length ? related : all.filter((v) => v.id !== vehicle.id)).slice(0, limit);
}

export async function allSlugsLive(): Promise<string[]> {
  const all = await loadAll();
  return all.map((v) => v.slug);
}

export async function modelsForBrandsLive(brands: string[]): Promise<string[]> {
  const all = await loadAll();
  const models = new Set<string>();
  for (const v of all) {
    if (!brands.length || brands.includes(v.brand)) models.add(v.model);
  }
  return [...models].sort();
}

export async function dependentOptionsLive(sel: {
  brand?: string;
  model?: string;
  bodyType?: string;
}): Promise<{
  models: string[];
  bodyTypes: { value: string; label: string }[];
  engines: string[];
}> {
  const all = await loadAll();
  const models = new Set<string>();
  const bodyTypes = new Map<string, string>();
  const engines = new Set<string>();
  for (const v of all) {
    if (sel.brand && v.brand !== sel.brand) continue;
    models.add(v.model);
    if (sel.model && v.model !== sel.model) continue;
    bodyTypes.set(v.bodyType, bodyTypeLabels[v.bodyType] ?? v.bodyType);
    if (sel.bodyType && v.bodyType !== sel.bodyType) continue;
    if (v.engineLabel) engines.add(v.engineLabel);
  }
  return {
    models: [...models].sort(),
    bodyTypes: [...bodyTypes.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    engines: [...engines].sort(),
  };
}
