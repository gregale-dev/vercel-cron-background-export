import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { handoff, previousUtcDay } from '../app/api/cron/handoff.js';

const [step, receiptFile] = process.argv.slice(2);
const base = process.env.GREGALE_EXPORT_URL;
const headers = {
  'X-Export-Key': process.env.EXPORT_KEY,
  ...(process.env.GREGALE_INVOKE_TOKEN ? { Authorization: `Bearer ${process.env.GREGALE_INVOKE_TOKEN}` } : {}),
};
const request = new Request('https://cron.example.invalid/api/cron', {
  headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
});
const now = new Date();
if (step === 'start') {
  const first = await handoff(request, process.env, now);
  const a = await first.json();
  assert.equal(first.status, 202, JSON.stringify(a));
  assert.equal(a.duplicate, false);
  const second = await handoff(request, process.env, now);
  const b = await second.json();
  assert.equal(second.status, 202, JSON.stringify(b));
  assert.deepEqual(b, { ...a, duplicate: true });
  assert.equal(b.status, 'accepted');
  assert.equal(b.window, previousUtcDay(now));
  const response = await fetch(new URL(`/exports/${a.run_id}/report.csv`, base), { headers });
  assert.equal(response.status, 409, await response.text());
  writeFileSync(receiptFile, JSON.stringify(a), { mode: 0o600 });
  console.log('Two cron handoffs returned the same run ID; file unavailable before work.');
} else if (step === 'finish') {
  const a = JSON.parse(readFileSync(receiptFile, 'utf8'));
  const status = await fetch(new URL(`/exports/${a.run_id}`, base), { headers });
  assert.equal(status.status, 200);
  const b = await status.json();
  assert.equal(b.status, 'succeeded');
  const response = await fetch(new URL(`/exports/${a.run_id}/report.csv`, base), { headers });
  assert.equal(response.status, 200);
  const csv = await response.text();
  assert.equal(csv, `window_date,report_item,value\n${a.window},visits,3\n${a.window},exports,1\n`);
  assert.equal(createHash('sha256').update(csv).digest('hex'), b.sha256);
  console.log('Export succeeded: three exact CSV lines and SHA-256 match.');
} else {
  throw new Error('Use start or finish with a receipt file path');
}
