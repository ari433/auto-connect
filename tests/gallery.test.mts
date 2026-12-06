import assert from 'node:assert/strict';
import test from 'node:test';
import { listingPhotoUrls } from '../supabase/functions/auto-connect-pricing-gateway/encar-photos.ts';
import { mergeVehiclePhotos } from '../src/lib/vehicles/photos.ts';

const id = '43067676';
const path = (number: number) => '/carpicture06/pic4306/' + id + '_' + String(number).padStart(3, '0') + '.jpg';
const cdn = 'https://ci.encar.com';

test('keeps every supplier-provided photo, normalizing paths and deduplicating', () => {
  const Photos = Array.from({ length: 24 }, (_, n) => '/carpicture' + path(n + 1));
  const urls = listingPhotoUrls({ car: { Id: id, Photos, details: { photos: [{ path: path(1) }, { location: '/carpicture' + path(25) }] } } }, id);
  assert.equal(urls.length, 25);
  assert.equal(urls[24], cdn + path(25));
});

test('rejects mismatched vehicles, fake hosts and price-only data', () => {
  assert.deepEqual(listingPhotoUrls({ Id: '77777777', Photos: [path(1)] }, id), []);
  assert.deepEqual(listingPhotoUrls({ Id: id, Price: 700, Photo: '/carpicture06/pic4306/' + id + '_' }, id), []);
  assert.deepEqual(listingPhotoUrls({ Id: id, Photos: ['https://example.test' + path(1), path(1).replace(id, '43069999'), '//ci.encar.com.evil.test' + path(1)] }, id), []);
});

test('merge keeps base cover plus extra views without duplicate resized Encar photos', () => {
  const images = mergeVehiclePhotos([{ url: cdn + path(1) + '?rw=1280', alt: 'Cover' }], [cdn + '/carpicture' + path(1), ...Array.from({ length: 21 }, (_, n) => cdn + path(n + 2))], 'Mercedes');
  assert.equal(images.length, 22);
  assert.equal(images[0].alt, 'Cover');
  assert.equal(images.at(-1)?.alt, 'Mercedes | Foto 22');
});
