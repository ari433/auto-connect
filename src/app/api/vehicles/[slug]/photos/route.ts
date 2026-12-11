import { getVehicleBySlug } from '@/lib/catalog';
import { fetchCarapisGallery } from '@/lib/providers/carapis/gallery';
import { idFromSlug } from '@/lib/vehicles/slug';
import { pricingWorkload } from '@/lib/pricing-workload';
import { encarCarIdFromUrl } from '@/lib/vehicles/encar';
import { mergeVehiclePhotos } from '@/lib/vehicles/photos';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const noStore = { 'Cache-Control': 'private, no-store' };
const browserCache = { 'Cache-Control': 'public, max-age=30', 'CDN-Cache-Control': 'public, s-maxage=60' };

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  // Only canonical, public catalogue URLs may initiate the supplier lookup.
  if (new URL(req.url).search || req.headers.get('sec-fetch-site') === 'cross-site') {
    return Response.json({ images: [] }, { status: 400, headers: noStore });
  }
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,250}$/.test(slug)) {
    return Response.json({ images: [] }, { status: 404, headers: noStore });
  }
  const vehicle = await getVehicleBySlug(slug).catch(() => null);
  if (!vehicle || vehicle.slug !== slug) {
    return Response.json({ images: [] }, { status: 404, headers: noStore });
  }
  const title = [vehicle.brand, vehicle.model, vehicle.variant].filter(Boolean).join(' ');
  const base = mergeVehiclePhotos(vehicle.images, [], title);
  let id = base.map(({ url }) => new URL(url)).filter((url) => url.origin === 'https://ci.encar.com')
    .map((url) => encarCarIdFromUrl(url.pathname)).find(Boolean);
  let images = base;
  const ref = idFromSlug(slug);
  // Carapis-hosted thumbnails no longer carry the Encar listing id. Ask the
  // detail API for this exact UUID rather than guessing from model/year.
  if (!id && ref) {
    const detail = await fetchCarapisGallery(ref);
    const detailed = mergeVehiclePhotos([], detail.urls, title);
    if (detailed.length > images.length) images = detailed;
    id = detail.encarId;
  }
  if (id) {
    const gallery = await pricingWorkload<{ urls: string[] }>({ op: 'encar-gallery', id }, 16_000).catch(() => null);
    if (Array.isArray(gallery?.urls)) {
      const extra = mergeVehiclePhotos([], gallery.urls, title);
      const hasOriginals = images.some((image) => new URL(image.url).origin === 'https://ci.encar.com');
      // A full source gallery replaces hosted copies rather than counting
      // the same angles twice. Keep the richer catalogue gallery if it wins.
      if (hasOriginals) images = mergeVehiclePhotos(images, gallery.urls, title);
      else if (extra.length > images.length) images = extra;
    }
  }
  return Response.json({ images }, {
    headers: images.length > base.length ? browserCache :
      { 'Cache-Control': 'public, max-age=15', 'CDN-Cache-Control': 'public, s-maxage=30' },
  });
}
