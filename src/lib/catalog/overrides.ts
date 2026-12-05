import { prisma } from '@/lib/prisma';
import { pricingViaWorkload, pricingWorkload } from '@/lib/pricing-workload';

let unavailableUntil = 0;
export async function readOverrides(refs: string[]): Promise<Map<string, number>> {
  if (!refs.length || Date.now() < unavailableUntil) return new Map();
  if (pricingViaWorkload) {
    try {
      const groups = Array.from({ length: Math.ceil(refs.length / 150) }, (_, i) => refs.slice(i * 150, (i + 1) * 150));
      const results = await Promise.all(groups.map((group) =>
        pricingWorkload<{ sourceRef: string; price: number }[]>({ op: 'overrides', refs: group }, 1600)));
      return new Map(results.flatMap((rows) => (rows ?? []).map((row) => [row.sourceRef, row.price] as const)));
    } catch {
      unavailableUntil = Date.now() + 10_000;
      return new Map();
    }
  }
  if (!process.env.DATABASE_URL) return new Map();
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
