import { getVehicleBySlug } from '@/lib/catalog';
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
  const id = base.map(({ url }) => new URL(url)).filter((url) => url.origin === 'https://ci.encar.com')
    .map((url) => encarCarIdFromUrl(url.pathname)).find(Boolean);
  if (!id) return Response.json({ images: base }, { headers: browserCache });
  const gallery = await pricingWorkload<{ urls: string[] }>({ op: 'encar-gallery', id }, 16_000).catch(() => null);
  const images = mergeVehiclePhotos(base, Array.isArray(gallery?.urls) ? gallery.urls : [], title);
  return Response.json({ images }, {
    headers: gallery ? browserCache : { 'Cache-Control': 'public, max-age=15', 'CDN-Cache-Control': 'public, s-maxage=30' },
  });
}
