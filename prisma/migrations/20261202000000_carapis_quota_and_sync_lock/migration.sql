-- Global daily request counter for upstream APIs (Carapis Free = 100 req/day).
CREATE TABLE IF NOT EXISTS "ApiQuota" (
    "provider"  TEXT         NOT NULL,
    "day"       DATE         NOT NULL,
    "used"      INTEGER      NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApiQuota_pkey" PRIMARY KEY ("provider", "day")
);

-- Single-row mutex so only one inventory sync runs at a time (GitHub Actions,
-- Vercel cron fallback, admin trigger). Works through the transaction pooler.
CREATE TABLE IF NOT EXISTS "SyncLock" (
    "id"         INTEGER      NOT NULL,
    "holder"     TEXT,
    "acquiredAt" TIMESTAMP(3),
    CONSTRAINT "SyncLock_pkey" PRIMARY KEY ("id")
);
INSERT INTO "SyncLock" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
