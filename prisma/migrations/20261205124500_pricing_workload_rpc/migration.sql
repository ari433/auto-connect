CREATE FUNCTION public.ac_workload_save_snapshot(p_key text, p_at timestamptz, p_expires timestamptz, p_data text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  INSERT INTO public."CatalogSnapshot" ("key", "capturedAt", "expiresAt", "data")
  SELECT p_key, p_at AT TIME ZONE 'UTC', p_expires AT TIME ZONE 'UTC', p_data
  WHERE p_key ~ '^carapis:v2:[a-z0-9_-]{0,40}:[0-9]{1,7}$'
    AND p_expires > now() AND p_at <= now() + INTERVAL '1 minute'
  ON CONFLICT ("key") DO UPDATE SET "capturedAt" = excluded."capturedAt",
    "expiresAt" = excluded."expiresAt", "data" = excluded."data"
  WHERE public."CatalogSnapshot"."capturedAt" < excluded."capturedAt";
$$;
CREATE FUNCTION public.ac_workload_price_override(p_ref text, p_price integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_ref !~ '^[A-Za-z0-9_-]{1,180}$' OR (p_price IS NOT NULL AND (p_price <= 0 OR p_price > 100000000)) THEN
    RAISE EXCEPTION 'Invalid pricing input';
  END IF;
  IF p_price IS NULL THEN
    DELETE FROM public."CatalogPriceOverride" WHERE "sourceRef" = p_ref;
  ELSE
    INSERT INTO public."CatalogPriceOverride" ("sourceRef", "price", "updatedAt")
    VALUES (p_ref, p_price, now() AT TIME ZONE 'UTC')
    ON CONFLICT ("sourceRef") DO UPDATE SET "price" = excluded."price", "updatedAt" = excluded."updatedAt";
  END IF;
  UPDATE public."Vehicle" SET "priceOverride" = p_price WHERE "sourceRef" = p_ref;
END;
$$;
REVOKE ALL ON FUNCTION public.ac_workload_save_snapshot(text, timestamptz, timestamptz, text), public.ac_workload_price_override(text, integer) FROM PUBLIC;
DO $$ DECLARE role_name text; BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.ac_workload_save_snapshot(text, timestamptz, timestamptz, text), public.ac_workload_price_override(text, integer) FROM %I', role_name);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.ac_workload_save_snapshot(text, timestamptz, timestamptz, text), public.ac_workload_price_override(text, integer) TO service_role;
  END IF;
END $$;
