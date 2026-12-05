import { PrismaClient } from '@prisma/client';

if (!process.env.DATABASE_URL || !process.env.ADMIN_TOKEN) {
  console.error('Production pricing release blocked: database or admin configuration is missing.');
  process.exit(1);
}

const client = new PrismaClient();
let timeout;
try {
  await Promise.race([
    Promise.all([
      client.catalogPriceOverride.findFirst({ select: { sourceRef: true } }),
      client.catalogSnapshot.findFirst({ select: { key: true } }),
      client.vehicle.findFirst({ select: { effectivePrice: true, sourcePriceUsd: true } }),
    ]),
    new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('timeout')), 8000); }),
  ]);
  console.log('The existing pricing database is reachable and ready.');
} catch {
  // Do not show credentials, connection strings, or rows in deployment logs.
  console.error('Production pricing release blocked: the existing pricing database could not be verified.');
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  await client.$disconnect();
}
