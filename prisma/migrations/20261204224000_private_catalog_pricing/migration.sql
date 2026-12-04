ALTER TABLE "Vehicle" ADD COLUMN "sourcePriceUsd" INTEGER,
  ADD COLUMN "effectivePrice" INTEGER GENERATED ALWAYS AS (COALESCE("priceOverride", "price")) STORED NOT NULL;
CREATE INDEX "Vehicle_effectivePrice_idx" ON "Vehicle"("effectivePrice");
CREATE TABLE "CatalogPriceOverride" (
  "sourceRef" TEXT NOT NULL PRIMARY KEY,
  "price" INTEGER NOT NULL CHECK ("price" > 0 AND "price" <= 100000000),
  "updatedAt" TIMESTAMP(3) NOT NULL
);
ALTER TABLE "Vehicle" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CatalogPriceOverride" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "Vehicle", "CatalogPriceOverride" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON "Vehicle", "CatalogPriceOverride" FROM anon';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON "Vehicle", "CatalogPriceOverride" FROM authenticated';
  END IF;
END $$;
