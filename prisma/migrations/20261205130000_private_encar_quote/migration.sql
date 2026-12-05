CREATE TABLE public."EncarQuoteBudget" (
  day date PRIMARY KEY,
  used smallint NOT NULL CHECK (used BETWEEN 1 AND 60),
  "lastSuccessAt" timestamptz(3)
);
ALTER TABLE public."EncarQuoteBudget" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."EncarQuoteBudget" FROM PUBLIC;

-- Expose one named, encrypted Vault credential to the authenticated gateway
-- only, without granting it access to any other Vault secrets or tables.
CREATE FUNCTION public.ac_encar_quote_key()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE allowed smallint; secret text;
BEGIN
  IF COALESCE(current_setting('request.jwt.claim.role', true),
     NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
     '') <> 'service_role' THEN
    RETURN NULL;
  END IF;
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets
    WHERE name = 'auto_connect_encar_quote_key' LIMIT 1;
  IF secret IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public."EncarQuoteBudget" (day, used)
  VALUES ((now() AT TIME ZONE 'UTC')::date, 1)
  ON CONFLICT (day) DO UPDATE SET used = public."EncarQuoteBudget".used + 1
    WHERE public."EncarQuoteBudget".used < 60
  RETURNING used INTO allowed;
  IF allowed IS NULL THEN RETURN NULL; END IF;
  RETURN secret;
END;
$$;
REVOKE ALL ON FUNCTION public.ac_encar_quote_key() FROM PUBLIC;
DO $$ DECLARE role_name text; BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.ac_encar_quote_key() FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON TABLE public."EncarQuoteBudget" FROM %I', role_name);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.ac_encar_quote_key() TO service_role;
  END IF;
END $$;
