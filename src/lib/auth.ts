import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { isConfirmedAdmin, supabaseAdminAuthEnabled } from '@/lib/supabase/config';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

export const ADMIN_COOKIE = 'ac_admin';

export function isValidAdminToken(token: string | undefined | null): boolean {
  const expected = process.env.ADMIN_TOKEN;
  if (supabaseAdminAuthEnabled() || !expected || !token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isSameOriginMutation(req: NextRequest): boolean {
  if (req.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = req.headers.get('origin');
  return !origin || origin === req.nextUrl.origin;
}

async function verifySupabaseAdmin(): Promise<boolean> {
  try {
    const auth = await getSupabaseAdminClient();
    if (!auth) return false;
    const { data, error } = await auth.client.auth.getUser();
    return !error && isConfirmedAdmin(data.user, auth.emails);
  } catch {
    return false;
  }
}

export async function isAuthorizedRequest(req: NextRequest): Promise<boolean> {
  if (req.method !== 'GET' && req.method !== 'HEAD' && !isSameOriginMutation(req)) return false;
  if (supabaseAdminAuthEnabled()) return verifySupabaseAdmin();
  return isValidAdminToken(req.headers.get('x-admin-token')) || isValidAdminToken(req.cookies.get(ADMIN_COOKIE)?.value);
}

export async function isAuthorizedSession(): Promise<boolean> {
  if (supabaseAdminAuthEnabled()) return verifySupabaseAdmin();
  return isValidAdminToken((await cookies()).get(ADMIN_COOKIE)?.value);
}

export async function requireAdminPage() {
  if (!(await isAuthorizedSession())) redirect('/admin/login');
}
