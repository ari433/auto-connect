import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { supabaseAdminConfig } from './config';

export async function getSupabaseAdminClient() {
  const config = supabaseAdminConfig();
  if (!config) return null;
  const store = await cookies();
  const client = createServerClient(config.url, config.key, {
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' },
    cookies: {
      getAll: () => store.getAll(),
      setAll(values) {
        try {
          for (const { name, value, options } of values) store.set(name, value, options);
        } catch {
          // Server Components are read-only. Middleware handles session refresh.
        }
      },
    },
  });
  return { client, emails: config.emails };
}
