CREATE TABLE "CatalogSnapshot" (
  "key" TEXT PRIMARY KEY,
  "capturedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "data" TEXT NOT NULL CHECK (length("data") BETWEEN 1 AND 1500000),
  CONSTRAINT "CatalogSnapshot_expiry" CHECK ("expiresAt" > "capturedAt" AND "expiresAt" <= "capturedAt" + INTERVAL '24 hours')
);
ALTER TABLE "CatalogSnapshot" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CatalogSnapshot" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON "CatalogSnapshot" FROM anon';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON "CatalogSnapshot" FROM authenticated';
  END IF;
END $$;
