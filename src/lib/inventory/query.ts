import type { Prisma } from '@prisma/client';
import type { CarQuery } from '../../types/car';

export function parseInventoryQuery(params: URLSearchParams): CarQuery {
  function integer(key: string, min: number, max: number) {
    const raw = params.get(key)?.trim();
    if (!raw || !/^\d+$/.test(raw)) return undefined;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= min && n <= max ? n : undefined;
  }
  return {
    brand: params.get('brand')?.trim() || undefined,
    model: params.get('model')?.trim() || undefined,
    yearMin: integer('year_min', 1886, 3000),
    yearMax: integer('year_max', 1886, 3000),
    priceMin: integer('price_min', 0, 2_147_483_647),
    priceMax: integer('price_max', 0, 2_147_483_647),
    limit: integer('limit', 1, 200),
    offset: integer('offset', 0, 2_147_483_647),
  };
}

export function inventoryDatabaseWhere(query: CarQuery): Prisma.VehicleWhereInput {
  const year = { gte: query.yearMin, lte: query.yearMax };
  const price = { gte: query.priceMin, lte: query.priceMax };
  return {
    hidden: false,
    status: { in: ['AVAILABLE', 'RESERVED', 'IN_TRANSIT'] },
    ...(query.brand ? { brand: { equals: query.brand, mode: 'insensitive' as const } } : {}),
    ...(query.model ? { model: { equals: query.model, mode: 'insensitive' as const } } : {}),
    ...(query.yearMin != null || query.yearMax != null ? { year } : {}),
    ...(query.priceMin != null || query.priceMax != null ? {
      OR: [{ priceOverride: price }, { priceOverride: null, price }],
    } : {}),
  };
}
