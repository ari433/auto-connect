import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventoryDatabaseWhere, parseInventoryQuery } from '../src/lib/inventory/query';

test('the database feed excludes admin-hidden and sold inventory', () => {
  assert.deepEqual(inventoryDatabaseWhere({}), {
    hidden: false,
    status: { in: ['AVAILABLE', 'RESERVED', 'IN_TRANSIT'] },
  });
});

test('the database price filter honors a manual price over the base price', () => {
  const range = { gte: 0, lte: 12_000 };
  assert.deepEqual(inventoryDatabaseWhere({ priceMin: 0, priceMax: 12_000 }).OR, [
    { priceOverride: range }, { priceOverride: null, price: range },
  ]);
});

test('invalid numeric values never reach the provider or Prisma', () => {
  const actual = parseInventoryQuery(new URLSearchParams(
    'brand=%20Kia%20&limit=Infinity&offset=-3&year_min=xyz&year_max=2026&price_min=0&price_max=99.5',
  ));
  assert.equal(actual.brand, 'Kia');
  assert.equal(actual.yearMax, 2026);
  assert.equal(actual.priceMin, 0);
  for (const k of ['limit', 'offset', 'yearMin', 'priceMax'] as const) assert.equal(actual[k], undefined);
  assert.equal(parseInventoryQuery(new URLSearchParams('limit=200&offset=1')).limit, 200);
});
