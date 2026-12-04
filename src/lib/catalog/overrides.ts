import { prisma } from '@/lib/prisma';

let unavailableUntil = 0;
export async function readOverrides(refs: string[]): Promise<Map<string, number>> {
  if (!refs.length || !process.env.DATABASE_URL || Date.now() < unavailableUntil) return new Map();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rows = await Promise.race([
      prisma.catalogPriceOverride.findMany({ where: { sourceRef: { in: refs } }, select: { sourceRef: true, price: true } }),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('price store unavailable')), 1200); }),
    ]);
    return new Map(rows.map((row) => [row.sourceRef, row.price]));
  } catch {
    unavailableUntil = Date.now() + 10_000;
    return new Map();
  } finally {
    clearTimeout(timer);
  }
}
