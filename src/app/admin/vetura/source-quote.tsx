'use client';

import { useState } from 'react';

export function SourceQuote({ id }: { id: string }) {
  const [data, setData] = useState<{ krw: number; available: boolean | null } | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function fetchQuote() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const r = await fetch(`/api/admin/vehicles/${encodeURIComponent(id)}/source-quote`, {
        method: 'POST', cache: 'no-store',
      });
      const body = await r.json();
      if (!r.ok) {
        setError(typeof body.error === 'string' ? body.error : 'Nuk u mor çmimi nga Encar.');
        return;
      }
      setData(body);
    } catch {
      setError('Nuk u mor çmimi nga Encar.');
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="mt-1 text-xs">
      {data ? (
        <p className="font-semibold tabular-nums text-ink" aria-live="polite">
          Encar: {new Intl.NumberFormat('de-DE').format(data.krw)} ₩
          {data.available === false ? ' · Nuk është më në shitje' : ''}
        </p>
      ) : (
        <button type="button" disabled={pending} onClick={fetchQuote} className="font-medium text-brand underline disabled:opacity-60">
          {pending ? 'Po kontrollohet…' : 'Merr çmimin nga Encar'}
        </button>
      )}
      {error ? <p role="status" className="mt-1 max-w-48 text-ink-muted">{error}</p> : null}
    </div>
  );
}
