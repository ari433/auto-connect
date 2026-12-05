if (process.env.VERCEL_ENV === 'preview') {
 const token = process.env.VERCEL_OIDC_TOKEN;
 if (!token) { console.error('No workload token available'); process.exit(1); }
 try {
  const r = await fetch('https://yjiykkbgeycuemakandc.supabase.co/functions/v1/auto-connect-pricing-gateway',{method:'POST',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(12000)});
  // A forbidden or database-unhealthy probe fails this preview, not production.
  if (r.status !== 204) { console.error('Workload verification failed; status:',r.status); process.exit(1); }
 } catch { console.error('Workload verification could not complete'); process.exit(1); }
}
