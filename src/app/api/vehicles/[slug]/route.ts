import { CatalogUnavailableError } from '@/lib/catalog/unavailable';
import { NextResponse } from 'next/server';
import { getVehicleBySlug, getRelatedVehicles } from '@/lib/catalog';

export const revalidate = 0;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  try {
    const vehicle = await getVehicleBySlug(slug);
    if (!vehicle) {
      return NextResponse.json({ error: 'Vetura nuk u gjet' }, { status: 404 });
    }
    const related = await getRelatedVehicles(vehicle);
    return NextResponse.json({ vehicle, related });
  } catch (error) {
    if (error instanceof CatalogUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 503, headers: { 'Retry-After': '60' } });
    }
    throw error;
  }
}
