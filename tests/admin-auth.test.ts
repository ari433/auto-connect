import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isConfirmedAdmin } from '../src/lib/supabase/config';

test('admin authorization requires an allowlisted, confirmed email', () => {
  const allowed = ['owner@example.com'];
  assert.equal(isConfirmedAdmin(null, allowed), false);
  assert.equal(isConfirmedAdmin({ email: 'owner@example.com' }, allowed), false);
  assert.equal(isConfirmedAdmin({ email: 'visitor@example.com', email_confirmed_at: '2026-12-04' }, allowed), false);
  assert.equal(isConfirmedAdmin({ email: 'OWNER@example.com', email_confirmed_at: '2026-12-04' }, allowed), true);
  assert.equal(isConfirmedAdmin({ email: 'owner@example.com', email_confirmed_at: '2026-12-04' }, []), false);
});
