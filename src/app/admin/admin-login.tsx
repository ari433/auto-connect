'use client';

import { useState } from 'react';
import { Lock } from 'lucide-react';

export function AdminLogin({ emailLogin }: { emailLogin: boolean }) {
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(false);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(emailLogin ? { email, password: token } : { token }),
      });
      if (!res.ok) throw new Error('bad');
      window.location.assign('/admin');
    } catch {
      setError(true);
      setPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm rounded-2xl border border-surface-border bg-white p-6 shadow-card sm:p-8">
      <span className="grid h-11 w-11 place-items-center rounded-xl bg-ink text-white">
        <Lock className="h-5 w-5" />
      </span>
      <h1 className="mt-4 text-xl font-semibold tracking-tight text-ink">Hyr në panel</h1>
      <p className="mt-1 text-sm text-ink-muted">{emailLogin ? 'Hyr me llogarine e autorizuar.' : 'Fut fjalekalimin e administrimit.'}</p>

      <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
        {emailLogin && (
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Emaili"
            aria-label="Emaili"
            autoComplete="username"
            required
            className="h-11 w-full rounded-xl border border-surface-border bg-white px-4 text-sm"
          />
        )}
        <input
          type="password"
          required
          aria-label="Fjalekalimi"
          autoComplete="current-password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Fjalëkalimi i adminit"
          autoFocus
          className="h-11 w-full rounded-xl border border-surface-border bg-white px-4 text-sm focus:border-ink/30 focus:outline-none focus:ring-2 focus:ring-brand/40"
        />
        <button
          type="submit"
          disabled={pending || !token || (emailLogin && !email)}
          className="inline-flex h-11 items-center justify-center rounded-xl bg-brand px-6 text-sm font-medium text-white transition-colors hover:bg-brand-600 disabled:opacity-60"
        >
          {pending ? 'Duke hyrë…' : 'Hyr'}
        </button>
        {error ? (
          <p className="text-sm text-brand">Nuk u kry hyrja. Kontrollo te dhenat dhe provo perseri.</p>
        ) : null}
      </form>
    </div>
  );
}
