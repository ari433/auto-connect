import { NextResponse, type NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { pricingViaWorkload, pricingWorkload } from '@/lib/pricing-workload';
import { isAuthorizedRequest } from '@/lib/auth';
import { liveAdminVehicles } from '@/lib/catalog/live';
import { CatalogUnavailableError } from '@/lib/catalog/unavailable';

export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  priceOverride: z.number().int().positive().max(100_000_000).nullable().optional(),
  featured: z.boolean().optional(),
  hidden: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0);

async function saveOverride(tx: Prisma.TransactionClient, sourceRef: string, price: number | null) {
  if (price == null) {
    await tx.catalogPriceOverride.deleteMany({ where: { sourceRef } });
  } else {
    await tx.catalogPriceOverride.upsert({ where: { sourceRef }, create: { sourceRef, price }, update: { price } });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthorizedRequest(req)) {
    return NextResponse.json({ error: 'I paautorizuar' }, { status: 401 });
  }
  // Next can rewrite nextUrl's hostname behind a reverse proxy. Compare
  // browser Origin against the actual request Host instead, and require HTTPS
  // on Vercel. The admin cookie remains host-only and SameSite.
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  const scheme = process.env.VERCEL ? 'https:' : req.nextUrl.protocol;
  if ((origin && (!host || origin !== `${scheme}//${host}`)) ||
      req.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Kërkesë e palejuar' }, { status: 403 });
  }
  const { id } = await params;
  const result = patchSchema.safeParse(await req.json().catch(() => null));
  if (!result.success || id.length > 180) {
    return NextResponse.json({ error: 'Të dhëna të pavlefshme' }, { status: 400 });
  }
  const data = result.data;
  try {
    if (req.nextUrl.searchParams.get('source') === 'live') {
      if (data.priceOverride === undefined || data.featured !== undefined || data.hidden !== undefined) {
        return NextResponse.json({ error: 'Për veturat live mund të ndryshojë vetëm çmimi.' }, { status: 400 });
      }
      const price = data.priceOverride;
      if (!(await liveAdminVehicles()).some((v) => v.id === id)) {
        return NextResponse.json({ error: 'Vetura nuk u gjet' }, { status: 404 });
      }
      if (pricingViaWorkload) {
        await pricingWorkload({ op: 'write-override', ref: id, price }, 4500);
      } else {
        await prisma.$transaction(async (tx) => {
          await saveOverride(tx, id, price);
          await tx.vehicle.updateMany({ where: { sourceRef: id }, data: { priceOverride: price } });
        });
      }
      return NextResponse.json({ ok: true, vehicle: { id, priceOverride: price } });
    }
    const vehicle = await prisma.$transaction(async (tx) => {
      const v = await tx.vehicle.update({
        where: { id }, data, select: { id: true, sourceRef: true, priceOverride: true, featured: true, hidden: true },
      });
      if (data.priceOverride !== undefined) await saveOverride(tx, v.sourceRef, data.priceOverride);
      return { id: v.id, priceOverride: v.priceOverride, featured: v.featured, hidden: v.hidden };
    });
    return NextResponse.json({ ok: true, vehicle });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return NextResponse.json({ error: 'Vetura nuk u gjet' }, { status: 404 });
    }
    if (!(error instanceof CatalogUnavailableError)) console.warn('[admin prices] save failed');
    return NextResponse.json({ error: 'Çmimi nuk u ruajt; burimi ose databaza nuk janë në dispozicion.' }, { status: 503 });
  }
}
