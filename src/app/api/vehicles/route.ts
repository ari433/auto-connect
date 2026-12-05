import { CatalogUnavailableError } from '@/lib/catalog/unavailable';
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { parseVehicleQuery } from '@/lib/search/query';
import { searchVehicles } from '@/lib/catalog';

export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const params = Object.fromEntries(req.nextUrl.searchParams.entries());
    const query = parseVehicleQuery(params);
    const result = await searchVehicles(query);
    return NextResponse.json(result, { headers: { 'X-Catalog-Revision': 'shared-v2-pricing' } });
  } catch (error) {
    if (error instanceof CatalogUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 503, headers: { 'Retry-After': '60', 'X-Catalog-Revision': 'shared-v2-pricing' } });
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: 'Parametra të pavlefshëm', details: error.flatten() },
        { status: 400 },
      );
    }
    console.error('[api/vehicles]', error);
    return NextResponse.json(
      { error: 'Gabim i brendshëm' },
      { status: 500 },
    );
  }
}
