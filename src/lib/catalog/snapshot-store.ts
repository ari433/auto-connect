import { prisma } from '@/lib/prisma';
import { pricingViaWorkload, pricingWorkload } from '@/lib/pricing-workload';

type Stored = { at: number; data: string; bridge: boolean };
const BRIDGE_KEY = 'carapis:release-bridge-v1';

function timed<T>(promise: Promise<T>, fallback: T, ms = 900): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(fallback); },
    );
  });
}

export async function readStoredSnapshot(key: string, allowBridge: boolean): Promise<Stored | null> {
  if (pricingViaWorkload) {
    return await pricingWorkload<Stored | null>({ op: 'snapshot', key, allowBridge }, 1800) ?? null;
  }
  if (!process.env.DATABASE_URL) return null;
  const rows = await timed(prisma.catalogSnapshot.findMany({
    where: { key: { in: allowBridge ? [key, BRIDGE_KEY] : [key] }, expiresAt: { gt: new Date() } },
    select: { key: true, capturedAt: true, data: true },
  }), []);
  const chosen = rows.find((row) => row.key === key) ?? rows.find((row) => row.key === BRIDGE_KEY);
  return chosen ? { at: chosen.capturedAt.getTime(), data: chosen.data, bridge: chosen.key === BRIDGE_KEY } : null;
}

export async function saveStoredSnapshot(key: string, at: number, expiresAt: number, data: string) {
  if (expiresAt <= Date.now() || data.length > 1_500_000) return;
  if (pricingViaWorkload) {
    await pricingWorkload({ op: 'save-snapshot', key, at, expiresAt, data }, 2300);
    return;
  }
  if (!process.env.DATABASE_URL) return;
  // A slower, older refresh must not overwrite a newer good snapshot.
  await timed(prisma.$executeRaw`
    INSERT INTO "CatalogSnapshot" ("key", "capturedAt", "expiresAt", "data")
    VALUES (${key}, ${new Date(at)}, ${new Date(expiresAt)}, ${data})
    ON CONFLICT ("key") DO UPDATE SET "capturedAt" = EXCLUDED."capturedAt",
      "expiresAt" = EXCLUDED."expiresAt", "data" = EXCLUDED."data"
    WHERE "CatalogSnapshot"."capturedAt" < EXCLUDED."capturedAt"
  `, 0);
}
