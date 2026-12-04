import { NextResponse } from 'next/server';
import { getFacets } from '@/lib/catalog';

export const revalidate = 0;

export async function GET() {
  const facets = await getFacets();
  return NextResponse.json(facets);
}
