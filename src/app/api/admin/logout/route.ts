import { NextResponse, type NextRequest } from 'next/server';
import { ADMIN_COOKIE, isSameOriginMutation } from '@/lib/auth';
import { supabaseAdminAuthEnabled } from '@/lib/supabase/config';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isSameOriginMutation(req)) return new Response(null, { status: 403 });
  const response = NextResponse.redirect(new URL('/admin/login', req.url), 303);
  response.headers.set('Cache-Control', 'private, no-store');
  if (supabaseAdminAuthEnabled()) {
    const auth = await getSupabaseAdminClient();
    if (auth) {
      const { error } = await auth.client.auth.signOut({ scope: 'local' });
      if (error) return new Response('Dalja deshtoi. Provo perseri.', { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
    }
  }
  response.cookies.delete(ADMIN_COOKIE);
  return response;
}
