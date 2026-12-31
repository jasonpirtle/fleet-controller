// Reading fleet-api from the page, and making its text safe to show.
export const h = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** What the page reads, and where. */
export const SOURCES = {
  agents: '/api/agents',
  context: '/api/context',
  usage: '/api/usage',
  drivers: '/api/drivers',
  permissions: '/api/permissions',
  tickets: '/api/tickets',
  workspaces: '/api/workspaces',
  aTeam: '/api/teams/a-team',
  handshakes: '/api/handshakes',
  inbox: '/api/inbox',
  launches: '/api/launches',
  workLog: '/api/work-log',
  limits: '/api/limits',
  activeSessions: '/api/sessions-active',
};

/** GET one route. Never throws: a failure is a value the page can show. */
export async function load(path, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(path);
    const body = await r.json().catch(() => null);
    if (!r.ok) return { error: body?.error || `HTTP ${r.status}`, offline: body?.code === 'FLEET_OFFLINE' };
    if (path === '/api/health' || path === '/controller-meta') return body ? { body } : { error: 'unreadable reply' };
    if (path === '/api/events-recent') {
      return Array.isArray(body?.events) ? { events: body.events, head: body.head ?? 0 } : { error: `unexpected reply from ${path}` };
    }
    if (path === '/api/teams/a-team') {
      const seats = body?.data?.seats;
      if (!Array.isArray(seats)) return { error: `unexpected reply from ${path}` };
      return { data: seats.flatMap(seat => Array.isArray(seat?.pin) ? seat.pin : []) };
    }
    if (!Array.isArray(body?.data)) return { error: `unexpected reply from ${path}` };
    return {
      data: body.data,
      ...(typeof body.session_id === 'string' ? { session_id: body.session_id } : {}),
      ...(Array.isArray(body.work_errors) ? { work_errors: body.work_errors } : {}),
      ...(Array.isArray(body.warnings) ? { warnings: body.warnings } : {}),
      ...(Array.isArray(body.errors) ? { errors: body.errors } : {}),
    };
  } catch {
    return { offline: true, error: 'the controller server is not responding' };
  }
}

export function connectionText(result) {
  if (result.offline) return { state: 'offline', text: 'fleet-api is not responding. The map shows the last known state.' };
  if (result.error) return { state: 'offline', text: `fleet-api error: ${result.error}` };
  if (!result.body.ok) return { state: 'offline', text: 'fleet-api is up, but its OpenCode service is down.' };
  if (result.body.hub && result.body.hub.connected === false) {
    return { state: 'warn', text: `Connected, but SSE hub disconnected${result.body.hub.error ? `: ${result.body.hub.error}` : ''}` };
  }
  const dropped = (result.body.work_log?.rejected || 0) + (result.body.work_log?.dropped || 0);
  if (dropped > 0) return { state: 'warn', text: `Connected (${dropped} work-log writes failed)` };
  return { state: 'online', text: 'Connected' };
}
