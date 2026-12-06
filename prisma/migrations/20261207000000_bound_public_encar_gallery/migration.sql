-- Public gallery traffic has a separate ceiling; keep the existing admin quote allowance intact.
CREATE TABLE IF NOT EXISTS public."EncarGalleryBudget" (
  day date PRIMARY KEY,
  used smallint NOT NULL CHECK (used BETWEEN 1 AND 30)
);
ALTER TABLE public."EncarGalleryBudget" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."EncarGalleryBudget" FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ac_encar_gallery_key()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE allowed smallint; secret text;
BEGIN
  IF COALESCE(current_setting('request.jwt.claim.role', true),
     NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
     '') <> 'service_role' THEN RETURN NULL; END IF;
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets
    WHERE name = 'auto_connect_encar_quote_key' LIMIT 1;
  IF secret IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public."EncarGalleryBudget" (day, used)
  VALUES ((now() AT TIME ZONE 'UTC')::date, 1)
  ON CONFLICT (day) DO UPDATE SET used = public."EncarGalleryBudget".used + 1
    WHERE public."EncarGalleryBudget".used < 30
  RETURNING used INTO allowed;
  RETURN CASE WHEN allowed IS NULL THEN NULL ELSE secret END;
END;
$$;
REVOKE ALL ON FUNCTION public.ac_encar_gallery_key() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ac_encar_gallery_key() TO service_role;
