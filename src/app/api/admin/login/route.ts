import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { ADMIN_COOKIE, isSameOriginMutation, isValidAdminToken } from '@/lib/auth';
import { isConfirmedAdmin, supabaseAdminAuthEnabled } from '@/lib/supabase/config';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const credentials = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(1024) });
const legacy = z.object({ token: z.string().min(1).max(1024) });
const headers = { 'Cache-Control': 'private, no-store' };
const denied = () => NextResponse.json({ ok: false }, { status: 401, headers });

export async function POST(req: NextRequest) {
  if (!isSameOriginMutation(req)) return denied();
  const payload: unknown = await req.json().catch(() => null);
  if (supabaseAdminAuthEnabled()) {
    const body = credentials.safeParse(payload);
    const auth = await getSupabaseAdminClient();
    if (!auth || !body.success || !auth.emails.includes(body.data.email.toLowerCase())) return denied();
    try {
      const { data, error } = await auth.client.auth.signInWithPassword(body.data);
      if (error || !isConfirmedAdmin(data.user, auth.emails)) {
        if (data.session) await auth.client.auth.signOut({ scope: 'local' });
        return denied();
      }
    } catch {
      return denied();
    }
    return NextResponse.json({ ok: true }, { headers });
  }
  const token = legacy.safeParse(payload);
  if (!token.success || !isValidAdminToken(token.data.token)) return denied();
  const response = NextResponse.json({ ok: true }, { headers });
  response.cookies.set(ADMIN_COOKIE, token.data.token, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 12,
  });
  return response;
}
