import { NextResponse, type NextRequest } from 'next/server';
import { runSync } from '@/lib/sync/engine';
import { prisma } from '@/lib/prisma';
import { carapisProvider } from '@/lib/providers/carapis';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Scheduled inventory synchronization (the quota-protecting path).
 *
 * Pulls the filtered set from Carapis, UPSERTS every returned vehicle by its
 * stable id, and marks vehicles that are no longer returned as SOLD — so new
 * cars appear and sold cars disappear automatically. GET /api/inventory then
 * serves instantly from the database when INVENTORY_SOURCE=db.
 *
 * Protected by CRON_SECRET. Vercel Cron sends `Authorization: Bearer <secret>`.
 * Configure the schedule in vercel.json (e.g. every 6 hours).
 */
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.get('authorization');
  return auth === `Bearer ${secret}`;
}

async function handle(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'I paautorizuar' }, { status: 401 });
  }
  // Fallback only: the primary daily sync runs on GitHub Actions at 07:00
  // Europe/Pristina. Carapis quota is per request (Free = 100/day), so never
  // spend it twice — skip if a successful run with data finished recently.
  const freshHours = Number(process.env.SYNC_FALLBACK_SKIP_HOURS ?? 20);
  const recent = await prisma.syncRun
    .findFirst({
      where: {
        status: 'SUCCESS',
        fetched: { gt: 0 },
        finishedAt: { gte: new Date(Date.now() - freshHours * 3_600_000) },
      },
      orderBy: { finishedAt: 'desc' },
      select: { id: true, finishedAt: true, fetched: true },
    })
    .catch(() => null);
  if (recent) {
    return NextResponse.json({ skipped: true, reason: 'recent successful sync', last: recent });
  }
  // Stay within the function's maxDuration; retirement only fires if the whole
  // catalogue is pulled to the end inside the budget.
  const result = await runSync(carapisProvider, { softDeadlineMs: 280_000 });
  const status = result.status === 'FAILED' ? 500 : 200;
  return NextResponse.json(result, { status });
}

export const GET = handle;
export const POST = handle;
