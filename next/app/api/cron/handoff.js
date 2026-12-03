import { timingSafeEqual } from 'node:crypto';

const reply = (body, status) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export function previousUtcDay(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1))
    .toISOString().slice(0, 10);
}

export async function handoff(request, env, now, send = fetch) {
  const expected = Buffer.from(`Bearer ${env.CRON_SECRET || ''}`);
  const actual = Buffer.from(request.headers.get('authorization') || '');
  if (env.CRON_SECRET?.length < 16 || !env.CRON_SECRET ||
      expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return reply({ error: 'Unauthorized' }, 401);
  }

  const window = previousUtcDay(now);
  try {
    if (!env.GREGALE_EXPORT_URL || !env.EXPORT_KEY) throw new Error('Export route not configured');
    const url = new URL('/exports', env.GREGALE_EXPORT_URL);
    if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') throw new Error('HTTPS required');
    const response = await send(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(env.GREGALE_INVOKE_TOKEN ? { Authorization: `Bearer ${env.GREGALE_INVOKE_TOKEN}` } : {}),
        'X-Export-Key': env.EXPORT_KEY,
      },
      body: JSON.stringify({ window }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status !== 202) return reply({ error: 'Export was not accepted' }, 502);
    const result = await response.json();
    if (result.window !== window || !/^[0-9a-f-]{36}$/.test(result.run_id) ||
        typeof result.duplicate !== 'boolean' || !['accepted', 'succeeded'].includes(result.status)) {
      return reply({ error: 'Unexpected receipt' }, 502);
    }
    return reply({ run_id: result.run_id, window, duplicate: result.duplicate, status: result.status }, 202);
  } catch {
    return reply({ error: 'Could not reach the export service' }, 502);
  }
}

