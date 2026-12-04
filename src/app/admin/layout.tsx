import type { ReactNode } from 'react';
import { Logo } from '@/components/ui/logo';
import { isAuthorizedSession } from '@/lib/auth';
import { AdminNav } from './admin-nav';

export const metadata = {
  title: 'Paneli i administrimit',
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const authorized = await isAuthorizedSession();
  if (!authorized) return <div className="container-tight py-8">{children}</div>;

  return (
    <div className="container-tight py-8 lg:py-10">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
        {/* Sidebar */}
        <aside className="lg:sticky lg:top-24 lg:w-60 lg:shrink-0">
          <div className="rounded-2xl border border-surface-border bg-white p-4 shadow-card">
            <div className="px-1 pb-3">
              <Logo href="/admin" />
            </div>
            <div className="mb-3 flex items-center justify-between px-1">
              <span className="text-[0.65rem] font-semibold uppercase tracking-eyebrow text-ink-faint">
                Administrim
              </span>
              <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500" title="I mbrojtur" />
            </div>
            <AdminNav />
          </div>
        </aside>

        {/* Content */}
        <main className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}
