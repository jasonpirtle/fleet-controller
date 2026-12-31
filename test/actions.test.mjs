import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createController } from '../server.mjs';
import * as A from '../public/controller-actions.js';

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));

// These isolate the inspector gate: enrichLiveDetails also calls the same messages route in the background.
test('(h) Session redraws cannot start a second read while one answer is pending', () => {
  const cache = { loading: false, nextRead: 0 };
  let started = 0;
  const render = now => {
    if (!A.mayReadSession(cache, now, true, false)) return;
    started += 1;
    cache.loading = true;
    cache.nextRead = now + 5000;
  };
  render(1000);
  render(1001);
  render(1002);
  render(1003);
  assert.equal(started, 1);
});

test('(i) Session reads stay throttled for five seconds after an answer', () => {
  const cache = { loading: false, nextRead: 6000 };
  assert.equal(A.mayReadSession(cache, 5999, true, false), false);
  assert.equal(A.mayReadSession(cache, 6000, true, false), true);
});

test('(j) a closed Session tab cannot start a read', () => {
  assert.equal(A.mayReadSession({ loading: false, nextRead: 0 }, 6000, false, false), false);
});

async function start(t, status = 200, opts = {}) {
  const seen = [];
  const fleet = http.createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    if (req.method === 'GET' && req.url === '/agents/human-supervisor/inbox') {
      if (opts.inboxHandler) return opts.inboxHandler(req, res);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ session_id: opts.sessionId || 'ses_human-supervisor_inbox_home', data: opts.inboxItems || [{ id: 'msg_1' }] }));
    }
    seen.push([req.method, req.url, text ? JSON.parse(text) : null]);
    if (status === null) return;
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(status === 200 ? '{"ok":true}' : '{"error":"busy"}');
  });
  const app = createController({ fleetUrl: `http://127.0.0.1:${await listen(fleet)}`, ...opts });
  const base = `http://127.0.0.1:${await listen(app)}`;
  t.after(() => { for (const s of [app, fleet]) { s.closeAllConnections(); s.close(); } });
  // A browser adds Origin to every write; node does not.
  const page = (path, init = {}) => fetch(base + path, { ...init, headers: { ...init.headers, origin: base } });
  return { base, seen, page };
}

test('every button reaches exactly one fleet-api route', async t => {
  const { seen, page } = await start(t);
  const from = 'human-supervisor';
  const cases = [
    [A.message('anvil', 'hi'), 'POST', '/agents/anvil/inbox', { text: 'hi', from, track: true }],
    [A.message('anvil', 'hi', { now: true }), 'POST', '/agents/anvil/inbox', { text: 'hi', from, track: true, delivery: 'steer' }],
    [A.message('pt', 'a\nb', { needs: ['input'] }), 'POST', '/agents/pt/inbox', { text: 'a\nb', from, needs: ['input'], topic: 'a' }],
    [A.ensure('anvil'), 'POST', '/agents/anvil/inbox/ensure', {}],
    [A.clear('anvil'), 'POST', '/agents/anvil/inbox/clear', {}],
    [A.stop('claude-cli:be'), 'POST', '/sessions/claude-cli%3Abe/interrupt', {}],
    [A.sessionModel('ses_a', 'x/y'), 'POST', '/sessions/ses_a/model', { model: 'x/y' }],
    [A.savedModel('anvil', 'v1', 'x/y'), 'PATCH', '/agents/anvil/profile', { version: 'v1', set: { model: 'x/y' }, by: from }],
    [A.bench('anvil', 'be', 'v1', false), 'PUT', '/agents/anvil/roles/be', { version: 'v1', enabled: false, by: from }],
    [A.newTicket({ request: 'do it', workspace: 'w' }), 'POST', '/tickets', { request: 'do it', from, workspace: 'w' }],
    [A.newTicket({ request: 'do it', workspace: '' }), 'POST', '/tickets', { request: 'do it', from }],
    [A.continueTicket('tkt_1', { note: 'n', agent: '' }), 'POST', '/tickets/tkt_1/continue', { from, note: 'n' }],
    [A.continueTicket('tkt_1', { close: true }), 'POST', '/tickets/tkt_1/continue', { from, close: true }],
    [A.cancelTicket('tkt_1', ''), 'POST', '/tickets/tkt_1/cancel', {}],
    [A.permit('p1', false), 'POST', '/permissions/p1/reply', { allow: false }],
    [A.ack('send-1'), 'POST', '/handshakes/send-1/ack', { agent: from }],
    [A.dismissInbox('ses_human-supervisor_inbox_home', 'msg_1'), 'DELETE', '/sessions/ses_human-supervisor_inbox_home/inbox/msg_1', null],
  ];
  for (const [request, ...want] of cases) {
    assert.equal((await A.send(request, page)).ok, true, want[1]);
    assert.deepEqual(seen.at(-1), want);
  }
  assert.equal(seen.length, cases.length);
});

test('a write from another site, of another kind, or with extra fields never reaches fleet-api', async t => {
  const { base, seen, page } = await start(t);
  const init = (body, headers = {}, method = 'POST') => ({ method, headers: { 'content-type': 'application/json', ...headers }, body });
  const status = async (path, i, f = page) => (await f(path, i)).status;
  const raw = (path, i) => fetch(base + path, i);
  assert.equal(await status('/api/agents/a/clear', init('{}'), raw), 403);
  assert.equal(await status('/api/agents/a/clear', init('{}', { origin: 'http://evil.example' }), raw), 403);
  assert.equal(await status('/api/agents/a/clear', init('{}', { 'content-type': 'text/plain' })), 415);
  assert.equal(await status('/api/agents/a/clear', init('{')), 400);
  assert.equal(await status('/api/agents/a/clear', init('[]')), 400);
  assert.equal(await status('/api/agents/a/inbox', init('{"text":"x","handshake":{}}')), 400);
  assert.equal(await status('/api/agents/a/inbox', init(JSON.stringify({ text: 'x'.repeat(300_000) }))), 413);
  for (const p of ['/api/agents/a%2Fb/clear', '/api/agents/..%2Fhomes/clear', '/api/agents/a/launch', '/api/homes/activate', '/api/service/start', '/api/sessions/a']) assert.equal(await status(p, init('{}')), 405, p);
  assert.equal(await status('/api/sessions/a', init('{}', {}, 'DELETE')), 405);
  assert.deepEqual(seen, []);
});

test('inbox delete allows any session_id returned by fleet-api and only items in that list; refuses everything else', async t => {
  const { base, seen, page } = await start(t);
  assert.equal((await fetch(`${base}/api/sessions/ses_human-supervisor_inbox_home/inbox/msg_1`, { method: 'DELETE' })).status, 403);
  assert.equal((await fetch(`${base}/api/sessions/ses_human-supervisor_inbox_home/inbox/msg_1`, { method: 'DELETE', headers: { origin: 'http://evil.example' } })).status, 403);
  assert.equal((await page('/api/sessions/ses_other_agent/inbox/msg_1', { method: 'DELETE' })).status, 403);
  assert.equal((await page('/api/sessions/ses_human-supervisor_inbox_home/inbox/msg_missing', { method: 'DELETE' })).status, 404);
  assert.deepEqual(seen, []);

  // Any session_id that GET /agents/human-supervisor/inbox currently reports is allowed when the item is in data.
  const custom = await start(t, 200, { sessionId: 'ses_custom_inbox_42', inboxItems: [{ id: 'msg_custom_1' }] });
  assert.equal((await custom.page('/api/sessions/ses_human-supervisor_inbox_home/inbox/msg_custom_1', { method: 'DELETE' })).status, 403);
  assert.deepEqual(custom.seen, []);
  assert.equal((await custom.page('/api/sessions/ses_custom_inbox_42/inbox/msg_custom_1', { method: 'DELETE' })).status, 200);
  assert.deepEqual(custom.seen, [['DELETE', '/sessions/ses_custom_inbox_42/inbox/msg_custom_1', null]]);

  const badId = await start(t, 200, { inboxHandler: (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"data":[]}'); } });
  assert.equal((await badId.page('/api/sessions/ses_human-supervisor_inbox_home/inbox/msg_1', { method: 'DELETE' })).status, 502);
  assert.deepEqual(badId.seen, []);

  const offline = await start(t, 200, { inboxHandler: (req, res) => { res.writeHead(500); res.end('{"error":"down"}'); } });
  assert.equal((await offline.page('/api/sessions/ses_human-supervisor_inbox_home/inbox/msg_1', { method: 'DELETE' })).status, 502);
  assert.deepEqual(offline.seen, []);
});

test('a refusal says why, and a timeout is not called a failure', async t => {
  const busy = await start(t, 409);
  assert.deepEqual(await A.send(A.clear('a'), busy.page), { ok: false, error: 'busy' });
  const slow = await start(t, null, { writeTimeoutMs: 80 });
  const r = await A.send(A.message('a', 'x'), slow.page);
  assert.equal(r.unsure, true);
  assert.match(r.error, /may still have gone through/);
});

test('conversations read the same from every lane', () => {
  assert.deepEqual(A.transcript([
    { type: 'assistant', content: [{ type: 'reasoning', text: 'no' }, { type: 'text', text: 'two' }] },
    { role: 'user', text: 'one' }, { type: 'tool', text: 'skip' },
  ]), [{ who: 'user', text: 'one' }, { who: 'assistant', text: 'two' }]);
});
