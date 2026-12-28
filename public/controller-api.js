// Reading fleet-api from the page, and making its text safe to show.
export const h = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** What the page reads, and where. */
export const SOURCES = {
  agents: '/api/agents', context: '/api/context', usage: '/api/usage', drivers: '/api/drivers',
  permissions: '/api/permissions', tickets: '/api/tickets', handshakes: '/api/handshakes', inbox: '/api/inbox',
};

/** GET one route. Never throws: a failure is a value the page can show. */
export async function load(path, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(path);
    const body = await r.json().catch(() => null);
    if (!r.ok) return { error: body?.error || `HTTP ${r.status}`, offline: body?.code === 'FLEET_OFFLINE' };
    if (path === '/api/health') return body ? { body } : { error: 'unreadable health reply' };
    return Array.isArray(body?.data)
      ? { data: body.data, ...(typeof body.session_id === 'string' ? { session_id: body.session_id } : {}) }
      : { error: `unexpected reply from ${path}` };
  } catch {
    return { offline: true, error: 'the controller server is not responding' };
  }
}

export function connectionText(result) {
  if (result.offline) return { state: 'offline', text: 'fleet-api is not responding. The map shows the last known state.' };
  if (result.error) return { state: 'offline', text: `fleet-api error: ${result.error}` };
  if (!result.body.ok) return { state: 'offline', text: 'fleet-api is up, but its OpenCode service is down.' };
  return { state: 'online', text: 'Connected' };
}
