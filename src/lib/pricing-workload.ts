import { headers } from 'next/headers';
import routing from './pricing-db-route.json';

export const pricingViaWorkload = 'workload' in routing && routing.workload === true;

export async function pricingWorkload<T>(body: Record<string, unknown>, ms: number): Promise<T | undefined> {
  if (!pricingViaWorkload) return undefined;
  const token = process.env.VERCEL_OIDC_TOKEN || (await headers()).get('x-vercel-oidc-token');
  if (!token) throw new Error('pricing workload identity unavailable');
  const res = await fetch('https://yjiykkbgeycuemakandc.supabase.co/functions/v1/auto-connect-pricing-gateway', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(ms), cache: 'no-store',
  });
  if (!res.ok) throw new Error('pricing store unavailable');
  return res.status === 204 ? undefined : res.json();
}
