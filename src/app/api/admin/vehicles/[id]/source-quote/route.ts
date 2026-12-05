import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedRequest } from '@/lib/auth';
import { liveAdminVehicles } from '@/lib/catalog/live';
import { encarCarIdFromUrl } from '@/lib/vehicles/encar';
import { pricingViaWorkload, pricingWorkload } from '@/lib/pricing-workload';

export const dynamic = 'force-dynamic';
export const maxDuration = 25;
const privateHeaders = { 'Cache-Control': 'private, no-store' };
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: privateHeaders });

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthorizedRequest(req)) return respond({ error: 'I paautorizuar' }, 401);
  const host = req.headers.get('host');
  const origin = req.headers.get('origin');
  const scheme = process.env.VERCEL ? 'https:' : req.nextUrl.protocol;
  if (!origin || !host || origin !== `${scheme}//${host}` ||
      req.headers.get('sec-fetch-site') === 'cross-site') return respond({ error: 'Kërkesë e palejuar' }, 403);

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(id)) return respond({ error: 'ID e pavlefshme' }, 400);
  try {
    const item = (await liveAdminVehicles()).find((v) => v.id === id);
    if (!item) return respond({ error: 'Vetura nuk u gjet në katalog' }, 404);
    const linkId = item.images.map((img) => {
      try {
        const url = new URL(img.url);
        if (url.hostname === 'encar.com' || url.hostname.endsWith('.encar.com')) return encarCarIdFromUrl(url.pathname);
      } catch { /* no verified source URL */ }
      return null;
    }).find(Boolean);
    if (!linkId || !pricingViaWorkload) return respond({ error: 'Nuk u gjet çmimi automatik. Provo linkun në Encar.' }, 503);
    const quote = await pricingWorkload<{ krw: number; available: boolean | null }>({ op: 'encar-quote', id: linkId }, 16_000);
    if (!quote || !Number.isSafeInteger(quote.krw) || quote.krw <= 0) {
      return respond({ error: 'Encar nuk e dha çmimin. Provo linkun në Encar.' }, 503);
    }
    return respond(quote, 200);
  } catch {
    return respond({ error: 'Encar nuk e dha çmimin tani. Provo linkun në Encar.' }, 503);
  }
}
