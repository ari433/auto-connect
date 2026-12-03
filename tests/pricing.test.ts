import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMarketplaceMarkup } from '../src/lib/pricing/marketplace';

test('strict Euro price tiers', () => {
  assert.equal(applyMarketplaceMarkup(9999), 11999);
  assert.equal(applyMarketplaceMarkup(10000), 12000);
  assert.equal(applyMarketplaceMarkup(10001), 13001);
  assert.equal(applyMarketplaceMarkup(20000), 23000);
  for (const invalid of [0, -1, NaN, Infinity]) assert.equal(applyMarketplaceMarkup(invalid), 0);
});
