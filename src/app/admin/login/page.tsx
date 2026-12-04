import { redirect } from 'next/navigation';
import { isAuthorizedSession } from '@/lib/auth';
import { supabaseAdminAuthEnabled } from '@/lib/supabase/config';
import { AdminLogin } from '../admin-login';

export default async function AdminLoginPage() {
  if (await isAuthorizedSession()) redirect('/admin');
  return <div className="pt-6 sm:pt-10"><AdminLogin emailLogin={supabaseAdminAuthEnabled()} /></div>;
}
