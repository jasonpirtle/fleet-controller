// Contract check against a running fleet-api: every route the page uses still has the shape it reads.
// Read-only. Run it after fleet-api changes: npm run check:fleet
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTES, fleetOrigin } from '../server.mjs';

export const CONTRACT = {
  '/health': ['ok', 'home'],
  '/agents': ['agent', 'roles', 'model', 'lane_up'],
  '/agents/context': ['agent', 'session_id', 'tokens', 'limit', 'idle', 'last_at'],
  '/agents/usage?days=7': ['agent', 'today'],
  '/drivers': ['name', 'sessions'],
  '/permissions': ['id', 'title'],
  '/tickets': ['id', 'request', 'state', 'hops'],
  '/teams/a-team': ['name', 'source', 'description', 'seats'],
  '/models': ['id', 'providerID'],
  '/workspaces': ['name', 'exists', 'git'],
  '/roles': ['version', 'data'],
  '/handshakes?limit=200': ['msg_id', 'sender', 'recipient', 'topic', 'state', 'created_at'],
  '/agents/human-supervisor/inbox': ['id', 'time', 'payload'],
  '/launches': ['id', 'agent', 'state'],
  '/work-log?limit=200': ['item_id', 'status'],
  '/limits': ['provider', 'window'],
  '/sessions?active=true': ['id', 'state'],
  '/events/recent?limit=400': ['head', 'events'],
};

/** Problems with one reply, as text. Empty means it matches. */
export function problems(route, status, body) {
  const keys = CONTRACT[route];
  if (!keys) return ['no contract written for this route'];
  if (status !== 200) return [`HTTP ${status}`];
  if (route === '/teams/a-team') {
    const data = body?.data;
    if (!data || typeof data !== 'object' || !Array.isArray(data.seats)) return ['team data.seats is not a list'];
    return CONTRACT[route].filter(k => !(k in data)).map(k => `missing field: ${k}`);
  }
  if (route === '/agents/human-supervisor/inbox' && (typeof body?.session_id !== 'string' || !body.session_id)) {
    return ['missing field: session_id'];
  }
  const single = ['/health', '/roles', '/events/recent?limit=400'].includes(route);
  if (!single && !Array.isArray(body?.data)) return ['data is not a list'];
  const rows = single ? [body ?? {}] : body.data;
  return [...new Set(rows.flatMap(row => keys.filter(k => !(k in row))))].map(k => `missing field: ${k}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fleet = fleetOrigin(process.env.FLEET_API_URL || undefined);
  for (const route of ROUTES.values()) {
    let found, note = '';
    try {
      const r = await fetch(fleet + route, { signal: AbortSignal.timeout(10_000) });
      const body = await r.json();
      found = problems(route, r.status, body);
      if (body?.data?.length === 0) note = ' (empty list: fields not checked)';
    } catch (e) { found = [e.cause?.code || e.message]; }
    if (found.length) process.exitCode = 1;
    console.log(`${found.length ? 'FAIL' : 'ok  '} ${route}${found.length ? `: ${found.join('; ')}` : note}`);
  }
}
