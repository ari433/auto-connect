import { legacyLive } from '@/lib/catalog/live';
import { CatalogUnavailableError } from '@/lib/catalog/unavailable';
import { NextResponse, type NextRequest } from 'next/server';
import { CarapisError, carapisStatus } from '@/lib/providers/carapis';
import { vehicleToCar } from '@/lib/inventory/from-db';
import { prisma } from '@/lib/prisma';
import type { Car, CarQuery } from '@/types/car';

export const revalidate = 0;

/**
 * GET /api/inventory
 *
 * The ONLY vehicle endpoint the frontend calls. Runs server-side; the Carapis
 * key never reaches the browser. Returns a `Car[]` sorted by price (KRW) in
 * DESCENDING order — highest price first.
 *
 * Source is selected by INVENTORY_SOURCE:
 *   • "db"   → served from the synced catalogue (instant, quota-protecting)
 *   • "live" → pulled from Carapis on each request (default; sold cars drop off)
 *
 * Both modes return the identical `Car` contract.
 */
const SOURCE = process.env.INVENTORY_SOURCE ?? 'live';

function parseQuery(req: NextRequest): CarQuery {
  const p = req.nextUrl.searchParams;
  const numeric = (key: string) => {
    const v = p.get(key);
    if (v == null || v.trim() === '') return undefined;
    const n = Number(v);
    return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  };
  return {
    brand: p.get('brand') ?? undefined,
    model: p.get('model') ?? undefined,
    yearMin: numeric('year_min'),
    yearMax: numeric('year_max'),
    priceMin: numeric('price_min'),
    priceMax: numeric('price_max'),
    limit: Math.min(200, Math.max(1, numeric('limit') ?? 40)),
    offset: Math.min(100_000, numeric('offset') ?? 0),
  };
}

const byPriceEurDesc = (a: Car, b: Car) => b.priceEUR - a.priceEUR;

export async function GET(req: NextRequest) {
  const query = parseQuery(req);

  try {
    const cars =
      SOURCE === 'db' ? await fromDatabase(query) : await fromLive(query);

    cars.sort(byPriceEurDesc);

    return NextResponse.json(cars, {
      headers: {
        // Serve from the edge/browser cache briefly to smooth traffic bursts.
        'Cache-Control': 'no-store',
        'X-Inventory-Source': SOURCE,
      },
    });
  } catch (err) {
    if (err instanceof CatalogUnavailableError) {
      return NextResponse.json({ error: err.message, code: 'CATALOG_UNAVAILABLE' }, { status: 503 });
    }
    if (err instanceof CarapisError) {
      // Do not leak internal detail on auth failures.
      const message =
        err.code === 'INVALID_API_KEY'
          ? 'Konfigurim i pavlefshëm i çelësit të API.'
          : err.code === 'RATE_LIMIT_EXCEEDED'
            ? 'Kufiri i kërkesave u tejkalua. Provoni sërish pas pak.'
            : 'Shërbimi i inventarit është përkohësisht i padisponueshëm.';

      const headers: Record<string, string> = {};
      if (err.retryAfter) headers['Retry-After'] = String(err.retryAfter);

      return NextResponse.json(
        { error: message, code: err.code },
        { status: err.httpStatus, headers },
      );
    }

    console.error('[api/inventory]', err);
    return NextResponse.json(
      { error: 'Gabim i brendshëm', code: 'INTERNAL_ERROR' },
      { status: 500 },
    );
  }
}

async function fromLive(query: CarQuery): Promise<Car[]> {
  return legacyLive(query);
}

async function fromDatabase(query: CarQuery): Promise<Car[]> {
  const rows = await prisma.vehicle.findMany({
    where: {
      status: { in: ['AVAILABLE', 'RESERVED', 'IN_TRANSIT'] },
      hidden: false,
      ...(query.priceMin != null || query.priceMax != null ? {effectivePrice: {gte: query.priceMin, lte: query.priceMax}} : {}),
      ...(query.yearMin != null || query.yearMax != null ? {year: {gte: query.yearMin, lte: query.yearMax}} : {}),
      ...(query.brand ? { brand: { equals: query.brand, mode: 'insensitive' } } : {}),
      ...(query.model ? { model: { equals: query.model, mode: 'insensitive' } } : {}),
      ...(query.yearMin != null || query.yearMax != null
        ? { year: { ...(query.yearMin != null ? { gte: query.yearMin } : {}), ...(query.yearMax != null ? { lte: query.yearMax } : {}) } }
        : {}),
    },
    orderBy: [{ effectivePrice: 'desc' }, { id: 'asc' }],
    take: query.limit ?? 40,
    skip: query.offset ?? 0,
  });
  return rows.map(vehicleToCar);
}

/** Lightweight diagnostics (no secrets) — handy while wiring up a key. */
export function HEAD() {
  const status = carapisStatus();
  return new NextResponse(null, {
    headers: {
      'X-Inventory-Source': SOURCE,
      'X-Carapis-Tier': status.tier,
      'X-Carapis-Base': status.baseUrl,
    },
  });
}
