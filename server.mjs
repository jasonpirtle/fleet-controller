// Fleet Controller server: the page, plus an allowlisted proxy to fleet-api.
// fleet-api over HTTP is the only dependency.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNotifier } from './notifier.mjs';

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));
const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8', CSS = 'text/css; charset=utf-8';
// Exact paths, so a request can never name another file.
const FILES = new Map([
  ['/', ['index.html', HTML]],
  ['/controller.js', ['controller.js', JS]],
  ['/controller-api.js', ['controller-api.js', JS]],
  ['/controller-actions.js', ['controller-actions.js', JS]],
  ['/controller-assistant.js', ['controller-assistant.js', JS]],
  ['/controller-dialog.js', ['controller-dialog.js', JS]],
  ['/controller-md.js', ['controller-md.js', JS]],
  ['/controller-map.js', ['controller-map.js', JS]],
  ['/controller-replay.js', ['controller-replay.js', JS]],
  ['/controller-replay.css', ['controller-replay.css', CSS]],
  ['/controller-sample.js', ['controller-sample.js', JS]],
  ['/controller.css', ['controller.css', CSS]],
]);
// Page path -> fleet-api path. A new route also goes in CONTRACT (scripts/check-fleet.mjs).
export const ROUTES = new Map([
  ['/api/health', '/health'],
  ['/api/agents', '/agents'],
  ['/api/context', '/agents/context'],
  ['/api/usage', '/agents/usage?days=7'],
  ['/api/drivers', '/drivers'],
  ['/api/permissions', '/permissions'],
  ['/api/tickets', '/tickets'],
  ['/api/teams/a-team', '/teams/a-team'],
  ['/api/handshakes', '/handshakes?limit=200'],
  ['/api/models', '/models'],
  ['/api/workspaces', '/workspaces'],
  ['/api/roles', '/roles'],
  ['/api/inbox', '/agents/human-supervisor/inbox'],
  ['/api/launches', '/launches'],
  ['/api/work-log', '/work-log?limit=200'],
  ['/api/limits', '/limits'],
  ['/api/sessions-active', '/sessions?active=true'],
  ['/api/events-recent', '/events/recent?limit=400'],
]);
// Agent pictures: a plain file name only, so nothing else can be reached through it.
const AVATAR = /^\/avatars\/[A-Za-z0-9][\w-]{0,63}\.(?:jpe?g|png|webp)$/;
// One path part: a plain name or id, never "." or "..", and nothing encoded except the ":" in a lane's session id.
const N = '([A-Za-z0-9](?:[\\w.-]|%3A|:){0,127})';
const route = (method, page, fleet, fields = null, check = null) => ({ method, page: new RegExp(`^${page.replaceAll(':n', N)}$`), fleet, fields, check });
// A profile write may change the model and nothing else.
const onlyModel = ({ set }) => (set && typeof set === 'object' && Object.keys(set).join() === 'model' && typeof set.model === 'string' ? null : 'only the model can be set');
const READS = [
  route('GET', '/api/launches/:n', '/launches/$1'),
  route('GET', '/api/work-log/:n', '/work-log?item=$1&limit=1000'),
  route('GET', '/api/agents/:n/profile', '/agents/$1/profile'),
  route('GET', '/api/agents/:n/inbox', '/agents/$1/inbox'),
  route('GET', '/api/sessions/:n/messages', '/sessions/$1/messages?limit=50&order=desc'),
];
/** Every write the page can make, with the only fields it may send. Anything else is refused here. */
export const WRITES = [
  route('POST', '/api/agents/:n/inbox', '/agents/$1/inbox', ['text', 'from', 'track', 'delivery', 'needs', 'topic']),
  route('POST', '/api/agents/:n/ensure', '/agents/$1/inbox/ensure', []),
  route('POST', '/api/agents/:n/clear', '/agents/$1/inbox/clear', []),
  route('PATCH', '/api/agents/:n/profile', '/agents/$1/profile', ['version', 'set', 'by'], onlyModel),
  route('PUT', '/api/agents/:n/roles/:n', '/agents/$1/roles/$2', ['version', 'enabled', 'by']),
  route('POST', '/api/sessions/:n/interrupt', '/sessions/$1/interrupt', []),
  route('POST', '/api/sessions/:n/model', '/sessions/$1/model', ['model']),
  route('POST', '/api/tickets', '/tickets', ['request', 'from', 'workspace']),
  route('POST', '/api/tickets/:n/continue', '/tickets/$1/continue', ['note', 'agent', 'from', 'close']),
  route('POST', '/api/tickets/:n/cancel', '/tickets/$1/cancel', ['reason']),
  route('POST', '/api/permissions/:n/reply', '/permissions/$1/reply', ['allow']),
  route('POST', '/api/handshakes/:n/ack', '/handshakes/$1/ack', ['agent']),
  route('DELETE', '/api/sessions/:n/inbox/:n', '/sessions/$1/inbox/$2', null),
];
const match = (list, method, pathname) => {
  const hit = list.find(r => r.method === method && r.page.test(pathname));
  return hit ? { path: pathname.replace(hit.page, hit.fleet), fields: hit.fields, check: hit.check } : null;
};
export const upstreamFor = pathname => ROUTES.get(pathname) || (AVATAR.test(pathname) ? pathname : null) || match(READS, 'GET', pathname)?.path || null;
const MAX_BODY = 256 * 1024;

/** The body of a write, checked. Throws {status, message}. */
async function writeBody(req, { fields, check }) {
  const refuse = (status, message) => Object.assign(new Error(message), { status });
  // The page's own origin only: another site open in the same browser must not press these buttons.
  if (req.headers.origin !== `http://${req.headers.host}`) throw refuse(403, 'unexpected origin');
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw refuse(415, 'send JSON');
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY) throw refuse(413, 'too large'); chunks.push(c); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw refuse(400, 'not valid JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw refuse(400, 'send a JSON object');
  const extra = Object.keys(body).filter(k => !fields.includes(k));
  if (extra.length) throw refuse(400, `unexpected field: ${extra.join(', ')}`);
  const wrong = check?.(body);
  if (wrong) throw refuse(400, wrong);
  return JSON.stringify(body);
}

const SECURITY = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
};

/** The fleet-api origin. Loopback only: this must never relay to another machine. */
export function fleetOrigin(value = 'http://127.0.0.1:8860') {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error(`FLEET_API_URL must be a loopback http address, got ${value}`);
  }
  return url.origin;
}

export function createController({
  fleetUrl,
  timeoutMs = 10_000,
  writeTimeoutMs = 60_000,
  readOnly = false,
  notify,
  notifyStatePath,
  notifyIntervalMs = 0,
  notifyPlatform = process.platform,
  notifyEnv = process.env,
  notifyLog = console.error,
} = {}) {
  const fleet = fleetOrigin(fleetUrl);
  const sseAbort = new Set();
  const json = (res, status, body) => {
    res.writeHead(status, { ...SECURITY, 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };

  async function verifyInboxDelete(req, pathname) {
    if (req.headers.origin !== `http://${req.headers.host}`) return { status: 403, error: 'unexpected origin' };
    const m = /^\/api\/sessions\/([^/]+)\/inbox\/([^/]+)$/.exec(pathname);
    let sessionId, itemId;
    try {
      sessionId = decodeURIComponent(m?.[1] || '');
      itemId = decodeURIComponent(m?.[2] || '');
    } catch {
      return { status: 400, error: 'invalid path parameter' };
    }
    try {
      const r = await fetch(`${fleet}/agents/human-supervisor/inbox`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
      const body = await r.json().catch(() => null);
      if (!r.ok || typeof body?.session_id !== 'string' || !body.session_id || !Array.isArray(body?.data)) {
        return { status: 502, error: 'cannot read current human-supervisor inbox session_id' };
      }
      if (body.session_id !== sessionId) return { status: 403, error: 'session_id does not match current human-supervisor inbox' };
      if (!body.data.some(item => item?.id === itemId)) return { status: 404, error: 'item is not in current human-supervisor inbox' };
      return null;
    } catch {
      return { status: 502, error: 'cannot read current human-supervisor inbox session_id' };
    }
  }

  async function relay(res, to, timeout, init = {}) {
    try {
      const r = await fetch(fleet + to, { ...init, signal: AbortSignal.timeout(timeout), redirect: 'error' });
      const body = Buffer.from(await r.arrayBuffer());
      res.writeHead(r.status, { ...SECURITY, 'content-type': r.headers.get('content-type') || 'application/json' });
      return res.end(body);
    } catch (e) {
      // A write that timed out may still have happened, so the page must not call it a failure.
      if (init.method && e.cause?.code !== 'ECONNREFUSED') return json(res, 504, { error: 'fleet-api did not answer in time', code: 'FLEET_TIMEOUT' });
      return json(res, 502, { error: `fleet-api unavailable: ${e.cause?.code || e.message}`, code: 'FLEET_OFFLINE' });
    }
  }

  async function relayEvents(req, res) {
    const q = new URL(req.url, 'http://127.0.0.1').searchParams;
    const since = /^\d+$/.test(q.get('since') || '') ? `?since=${q.get('since')}` : '';
    const ac = new AbortController();
    sseAbort.add(ac);
    const connectTimer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
    const cleanup = () => {
      clearTimeout(connectTimer);
      sseAbort.delete(ac);
      ac.abort();
    };
    req.on('close', cleanup);
    try {
      const r = await fetch(`${fleet}/events${since}`, {
        signal: ac.signal,
        redirect: 'error',
        headers: { accept: 'text/event-stream' },
      });
      clearTimeout(connectTimer);
      if (!r.ok || !r.body) {
        sseAbort.delete(ac);
        return json(res, r.status || 502, { error: `events stream HTTP ${r.status || 502}` });
      }
      res.writeHead(200, {
        ...SECURITY,
        'content-type': 'text/event-stream; charset=utf-8',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      const reader = r.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!res.destroyed) res.write(value);
      }
      if (!res.writableEnded) res.end();
    } catch {
      if (!res.headersSent) json(res, 502, { error: 'fleet-api events stream unavailable', code: 'FLEET_OFFLINE' });
      else if (!res.writableEnded) res.end();
    } finally {
      clearTimeout(connectTimer);
      sseAbort.delete(ac);
    }
  }

  const server = http.createServer(async (req, res) => {
    // Loopback hosts only, so a hostile page cannot reach this through DNS rebinding.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return json(res, 403, { error: 'unexpected host' });
    const pathname = req.url.split('?')[0];
    if (req.method !== 'GET') {
      const write = match(WRITES, req.method, pathname);
      if (!write) return json(res, 405, { error: 'not something the controller can do' });
      if (readOnly) { res.setHeader('connection', 'close'); return json(res, 403, { error: 'Read-only mode: live agents cannot be changed from here' }); }
      if (req.method === 'DELETE') {
        const err = await verifyInboxDelete(req, pathname);
        if (err) { res.setHeader('connection', 'close'); return json(res, err.status, { error: err.error }); }
        return relay(res, write.path, writeTimeoutMs, { method: 'DELETE' });
      }
      let body;
      try { body = await writeBody(req, write); }
      catch (e) { res.setHeader('connection', 'close'); return json(res, e.status || 400, { error: e.message }); }
      return relay(res, write.path, writeTimeoutMs, { method: req.method, headers: { 'content-type': 'application/json' }, body });
    }

    if (pathname === '/controller-meta') return json(res, 200, { readOnly: Boolean(readOnly) });
    if (pathname === '/api/events') return relayEvents(req, res);

    const file = FILES.get(pathname);
    if (file) {
      try {
        const body = await fs.promises.readFile(path.join(PUBLIC, file[0]));
        res.writeHead(200, { ...SECURITY, 'content-type': file[1] });
        return res.end(body);
      } catch (e) {
        return json(res, 500, { error: `cannot read ${file[0]}: ${e.message}` });
      }
    }

    const upstream = upstreamFor(pathname);
    if (!upstream) return json(res, 404, { error: 'not found' });
    return relay(res, upstream, timeoutMs);
  });

  if (notify || notifyStatePath || notifyIntervalMs > 0) {
    const notifier = createNotifier({
      fleetUrl: fleet,
      ...(notifyStatePath ? { statePath: notifyStatePath } : {}),
      ...(notify ? { sendToast: notify } : {}),
      env: notifyEnv,
      platform: notifyPlatform,
      log: notifyLog,
      timeoutMs,
    });
    server.checkNotifications = () => notifier.check();
    if (notifyIntervalMs > 0) {
      notifier.check();
      const timer = setInterval(() => notifier.check(), notifyIntervalMs);
      timer.unref();
      server.on('close', () => clearInterval(timer));
    }
  }

  server.on('close', () => { for (const ac of sseAbort) ac.abort(); sseAbort.clear(); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.FLEET_CONTROLLER_PORT) || 8880;
  const fleetUrl = process.env.FLEET_API_URL || undefined;
  const readOnly = process.env.FLEET_CONTROLLER_READONLY === '1';
  const notifyIntervalMs = Number(process.env.FLEET_CONTROLLER_NOTIFY_MS) || 15_000;
  const notifyStatePath = process.env.FLEET_CONTROLLER_NOTIFY_STATE || undefined;
  createController({ fleetUrl, readOnly, notifyIntervalMs, notifyStatePath }).listen(port, '127.0.0.1', () => {
    console.log(`Fleet Controller${readOnly ? ' (read-only)' : ''} http://127.0.0.1:${port} -> fleet-api ${fleetOrigin(fleetUrl)}`);
  });
}
