import { handoff } from './handoff.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 10;

export function GET(request) {
  return handoff(request, process.env, new Date());
}
