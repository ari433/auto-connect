export function supabaseAdminAuthEnabled() {
  return process.env.ADMIN_AUTH_MODE === 'supabase';
}

export function supabaseAdminConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const emails = (process.env.SUPABASE_ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!url || !key?.startsWith('sb_publishable_') || emails.length === 0) return null;
  try {
    const origin = new URL(url);
    if (origin.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && origin.hostname === '127.0.0.1')) return null;
    return { url: origin.origin, key, emails };
  } catch {
    return null;
  }
}

export function isConfirmedAdmin(
  user: { email?: string; email_confirmed_at?: string } | null | undefined,
  emails: readonly string[],
) {
  return Boolean(user?.email_confirmed_at && user.email && emails.includes(user.email.toLowerCase()));
}
