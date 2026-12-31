// What each button sends. Pure builders: {method, path, body}. The page does the sending.
export const FROM = 'human-supervisor';
export const MAX_TEXT = 100_000;
const seg = encodeURIComponent;

/** Short on purpose: each one costs the agent a turn. */
export const QUESTIONS = {
  status: 'Status check from the controller. In at most 3 short lines: what you are working on, what is done, what is left. Do not start new work for this.',
  eta: 'When will your current work be finished? Reply in one line: your best estimate and what it depends on. Say so if you cannot estimate. Do not start new work for this.',
  next: 'What will you do next, and what are you waiting for? Reply in at most 2 short lines. Do not start new work for this.',
  stuck: 'Is anything blocking you? Reply "Not blocked", or say in at most 3 short lines what blocks you and what you need, and from whom. Do not start new work for this.',
};
export const RESUME = 'Start or continue your last assigned work. If you have none, say so in one line and stop.';

/** `track` gives a launch to follow for the reply. `now` steers into a running turn (OpenCode lane only). */
export const message = (agent, text, { now = false, needs = null, topic = null } = {}) => ({
  method: 'POST', path: `/api/agents/${seg(agent)}/inbox`,
  body: { text, from: FROM, ...(needs ? { needs, topic: (topic || text.trim().split('\n')[0]).slice(0, 120) } : { track: true }), ...(now ? { delivery: 'steer' } : {}) },
});
export const ensure = agent => ({ method: 'POST', path: `/api/agents/${seg(agent)}/ensure`, body: {} });
export const clear = agent => ({ method: 'POST', path: `/api/agents/${seg(agent)}/clear`, body: {} });
export const stop = session => ({ method: 'POST', path: `/api/sessions/${seg(session)}/interrupt`, body: {} });
export const sessionModel = (session, model) => ({ method: 'POST', path: `/api/sessions/${seg(session)}/model`, body: { model } });
export const savedModel = (agent, version, model) => ({ method: 'PATCH', path: `/api/agents/${seg(agent)}/profile`, body: { version, set: { model }, by: FROM } });
export const bench = (agent, role, version, enabled) => ({ method: 'PUT', path: `/api/agents/${seg(agent)}/roles/${seg(role)}`, body: { version, enabled, by: FROM } });
export const newTicket = ({ request, workspace }) => ({ method: 'POST', path: '/api/tickets', body: { request, from: FROM, ...(workspace ? { workspace } : {}) } });
export const continueTicket = (id, { note, agent, close } = {}) => ({
  method: 'POST', path: `/api/tickets/${seg(id)}/continue`, body: { from: FROM, ...(note ? { note } : {}), ...(agent ? { agent } : {}), ...(close ? { close: true } : {}) },
});
export const cancelTicket = (id, reason) => ({ method: 'POST', path: `/api/tickets/${seg(id)}/cancel`, body: reason ? { reason } : {} });
export const permit = (id, allow) => ({ method: 'POST', path: `/api/permissions/${seg(id)}/reply`, body: { allow } });
export const ack = id => ({ method: 'POST', path: `/api/handshakes/${seg(id)}/ack`, body: { agent: FROM } });
export const dismissInbox = (session, item) => ({ method: 'DELETE', path: `/api/sessions/${seg(session)}/inbox/${seg(item)}` });

export function helpText(agent, { problem, ticket }) {
  return [`${agent} needs your help.`, ticket ? `Ticket: ${ticket}` : null, '', problem, '', `Send what you find to ${agent} with send_message. Do not take over the work unless it asks you to.`].filter(x => x !== null).join('\n');
}
export function contextText({ note, fileName, fileText }) {
  return ['Extra context for your current work. Use it from here on; no reply is needed.', note || null, fileText ? `File: ${fileName}\n\n${fileText}` : null].filter(Boolean).join('\n\n');
}

/** Send one request. Never throws. A timeout is not a failure: the work may have happened. */
export async function send(request, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(request.path, { method: request.method, ...(request.body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body) } : {}) });
    const body = await r.json().catch(() => null);
    if (r.ok && body?.ok !== false) return { ok: true, body };
    if (body?.code === 'FLEET_TIMEOUT') return { ok: false, unsure: true, error: 'fleet-api did not answer in time. It may still have gone through, so check before pressing again.' };
    return { ok: false, error: body?.error || `HTTP ${r.status}` };
  } catch {
    return { ok: false, unsure: true, error: 'Lost contact with the controller server. Check before pressing again.' };
  }
}
export const launchOf = body => body?.launch_id || body?.data?.launch_id || null;
export const FINAL = ['done', 'failed', 'aborted', 'timeout'];

const errorText = (err, fallback = 'Turn failed') => {
  if (!err) return fallback;
  if (typeof err === 'string') return err;
  const kind = err.type || err.code || err.name || '';
  const msg = err.message || err.error || err.data?.message || '';
  return [kind, msg].filter(Boolean).join(': ') || fallback;
};

/** Messages of a session as plain rows, oldest first. Lanes store text differently, and failed turns stay visible. */
export function transcript(list) {
  return (list || []).map(m => {
    const rawWho = m.role || m.type || 'message';
    const text = m.text || (Array.isArray(m.content) ? m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') : '');
    if (rawWho === 'idle' && (m.outcome === 'failed' || m.error)) {
      return { who: 'error', text: errorText(m.error, 'Turn ended with a failure.'), at: m.time?.created || 0 };
    }
    if ((m.failed || m.error) && ['user', 'assistant'].includes(rawWho)) {
      return { who: 'error', text: text ? `${errorText(m.error, 'Failed turn')} — partial output:\n${text}` : errorText(m.error, 'Turn failed with no text output.'), at: m.time?.created || 0 };
    }
    if (!text || !['user', 'assistant'].includes(rawWho)) return null;
    return { who: rawWho, text, ...(m.time?.created ? { at: m.time.created } : {}) };
  }).filter(Boolean).reverse();
}

/** One-line tool input summary for chat transcripts. */
export function toolSummary(name, input) {
  if (!input || typeof input !== 'object') return '';
  const clip = (s, max = 140) => (String(s).length > max ? `${String(s).slice(0, max - 1)}…` : String(s));
  if (name === 'shell' && input.command) return clip(input.command);
  for (const k of ['command', 'pattern', 'query', 'url', 'filePath', 'path', 'description', 'prompt']) {
    if (typeof input[k] === 'string' && input[k]) return clip(input[k]);
  }
  const first = Object.values(input).find(v => typeof v === 'string' && v);
  return first ? clip(first) : clip(JSON.stringify(input));
}

/** Normalize newest-first session data into chronological rich conversation items. */
export function richMessages(list) {
  return (list || []).slice().reverse().map((m, idx) => {
    const type = m.type || m.role || 'message';
    const id = m.id || `${type}:${m.time?.created || idx}`;
    if (type === 'user') {
      const text = m.text || (Array.isArray(m.content) ? m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') : '');
      return { ...m, id, type: 'user', text, files: Array.isArray(m.files) ? m.files : [] };
    }
    if (type === 'assistant') {
      const content = Array.isArray(m.content) && m.content.length
        ? m.content
        : (m.text ? [{ type: 'text', text: m.text }] : []);
      return {
        ...m, id, type: 'assistant', content,
        error: m.error ? { message: errorText(m.error, 'The model returned an error') } : (m.failed ? { message: 'Turn failed' } : null),
      };
    }
    if (type === 'idle') {
      return {
        ...m, id, type: 'idle', outcome: m.outcome || (m.error ? 'failed' : 'succeeded'),
        error: m.error ? { message: errorText(m.error, 'Run failed') } : null,
      };
    }
    return { ...m, id, type };
  });
}

/** A Session-tab read is eligible only while open, after the interval, and with no request in flight. */
export function mayReadSession(cache, now, sessionOpen = true, sample = false) {
  return !sample && sessionOpen && !cache.loading && now >= cache.nextRead;
}
