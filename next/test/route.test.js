import test from 'node:test';
import assert from 'node:assert/strict';
import { handoff, previousUtcDay } from '../app/api/cron/handoff.js';

const now = new Date('2026-01-01T02:05:00Z');
const env = {
  CRON_SECRET: 'synthetic-long-cron-value',
  GREGALE_EXPORT_URL: 'https://example.invalid',
  EXPORT_KEY: 'fixture-key',
};
const auth = new Request('https://example.invalid/api/cron', {
  headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
});

test('UTC window crosses month and year boundaries', () => {
  assert.equal(previousUtcDay(now), '2025-12-31');
});
test('missing or wrong cron token does not send a job request', async () => {
  const result = await handoff(new Request(auth.url), env, now, () => assert.fail('unexpected fetch'));
  assert.equal(result.status, 401);
});
test('handoff reads the accepted receipt and does not wait for the file', async () => {
  const run_id = '872d307c-15c2-48a4-a133-b43d521c6406';
  const result = await handoff(auth, env, now, async (url, request) => {
    assert.equal(url.pathname, '/exports');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.deepEqual(JSON.parse(request.body), { window: '2025-12-31' });
    return Response.json({ run_id, window: '2025-12-31', duplicate: false, status: 'accepted' }, { status: 202 });
  });
  assert.equal(result.status, 202);
  assert.equal((await result.json()).run_id, run_id);
});
test('downstream rejection or invalid receipt is not acknowledged', async () => {
  assert.equal((await handoff(auth, env, now, async () => new Response(null, { status: 503 }))).status, 502);
  assert.equal((await handoff(auth, env, now, async () => Response.json({}, { status: 202 }))).status, 502);
});
