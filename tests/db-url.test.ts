import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Supabase redirect keeps credentials encoded; migrations use session mode', async () => {
  const { toSupabasePooler } = await import('../scripts/db-url.mjs');
  const previous = process.env.SUPABASE_POOLER_HOST;
  try {
    const host = 'aws-0-example-1.pooler.supabase.com';
    process.env.SUPABASE_POOLER_HOST = host;
    const direct = 'postgresql://prisma:p%40ss@db.abcdefghijklmnopqrst.supabase.co:5432/postgres';
    const session = new URL(toSupabasePooler(direct));
    assert.equal(session.hostname, host);
    assert.equal(session.port, '5432');
    assert.equal(session.username, 'prisma.abcdefghijklmnopqrst');
    assert.equal(session.password, 'p%40ss');
    assert.equal(session.searchParams.get('sslmode'), 'require');
    assert.equal(session.searchParams.has('pgbouncer'), false);
    assert.equal(toSupabasePooler(session.href), session.href);
    delete process.env.SUPABASE_POOLER_HOST;
    assert.equal(toSupabasePooler(direct), direct);
  } finally {
    if (previous === undefined) delete process.env.SUPABASE_POOLER_HOST;
    else process.env.SUPABASE_POOLER_HOST = previous;
  }
});
