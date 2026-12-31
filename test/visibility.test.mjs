import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createController } from '../server.mjs';
import { transcript } from '../public/controller-actions.js';
import { fixHint, humanError, incidents, stations, until } from '../public/controller-map.js';

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
async function waitFor(check, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.ok(check(), 'condition not met before timeout');
}

test('driver errors and activeSessions match real owner, never misattributing agy', () => {
  const now = Date.parse('2026-12-30T23:45:00Z');
  const list = stations({
    agents: [
      { agent: 'agy', roles: [{ role: 'router', enabled: true }], model: 'gemini/gemini-4-neon', lane: 'agy', lane_up: true },
      { agent: 'fe-agent', roles: [{ role: 'fe', enabled: true }], model: 'gemini/gemini-4-hydrogen', lane: 'agy', lane_up: true },
      { agent: 'devops-engineer', roles: [{ role: 'devops', enabled: true }], model: 'gemini/gemini-4-carbon', lane: 'agy', lane_up: true },
      { agent: 'claude', roles: [{ role: 'sr', enabled: true }], model: 'anthropic/claude-opus-5-5', lane: 'claude-cli', lane_up: true },
    ],
    context: [
      { agent: 'fe-agent', session_id: 'agy:fe-active', tokens: 24000, limit: 150000, idle: false, last_at: '2026-12-30T23:44:00Z' },
      { agent: 'devops-engineer', session_id: 'agy:new-healthy', tokens: 12000, limit: 150000, idle: true, last_at: '2026-12-30T23:40:00Z' },
      { agent: 'claude', session_id: 'claude-cli:claude', tokens: 66000, limit: 150000, idle: true, last_at: '2026-12-30T23:36:00Z' },
    ],
    activeSessions: [
      { id: 'agy:fe-active', agent: 'agy', title: 'agy', driver: 'agy', state: 'working', location: { directory: 'C:\\work\\repo' }, time: { updated: Date.parse('2026-12-30T23:44:30Z') } },
      { id: 'agy:unowned-session', agent: 'agy', title: 'agy', driver: 'agy', state: 'working', location: { directory: 'C:\\work\\other' }, time: { updated: Date.parse('2026-12-30T23:44:00Z') } },
    ],
    drivers: [
      {
        name: 'agy',
        sessions: [
          { id: 'agy:old-err', agent: 'agy', title: 'inbox-devops-engineer', state: 'error', createdAt: '2026-12-30T21:53:00Z' },
          { id: 'agy:fe-active', agent: 'agy', title: 'inbox-fe-agent', state: 'busy', createdAt: '2026-12-30T23:40:00Z' },
        ],
      },
      { name: 'claude-cli', sessions: [{ id: 'claude-cli:claude', agent: 'claude', state: 'error', alive: false, createdAt: '2026-12-30T23:36:00Z' }] },
    ],
    launches: [
      { id: 'ln_1', agent: 'devops-engineer', state: 'timeout', session_id: 'agy:old-err', ticket: '146.2', started: '2026-12-30T21:43:00Z', finished: '2026-12-30T21:53:00Z', error: 'turn stale: no session activity for 600s' },
      { id: 'ln_2', agent: 'claude', state: 'failed', session_id: 'claude-cli:claude', started: '2026-12-30T23:35:00Z', finished: '2026-12-30T23:38:00Z', error: 'turn ended: failed' },
    ],
  }, now);
  const byId = Object.fromEntries(list.map(s => [s.id, s]));
  assert.equal(byId.agy.state, 'idle');
  assert.equal(byId.agy.activeCount, 0);
  assert.equal(byId.agy.issue, null);
  assert.equal(byId['fe-agent'].state, 'working');
  assert.equal(byId['fe-agent'].activeCount, 1);
  assert.equal(byId['devops-engineer'].state, 'idle');
  assert.ok(byId['devops-engineer'].recentFailures.length >= 1);
  assert.equal(byId.claude.state, 'failed');
  assert.match(byId.claude.issue.text, /CLI turn ended with error.*alive: false/);
});

test('failures support live launch fields, clear after newer success, explain limit/cut-off/PRIME-ID, and carry job info (#19)', () => {
  const now = Date.parse('2026-12-30T23:45:00Z');
  assert.equal(humanError('chatgpt-limit (429): usage limit reached, resets at 01:30 UTC'), 'Usage limit reached (resets 01:30 UTC)');
  assert.equal(humanError('output truncated (max_tokens)'), 'Turn cut off (output limit reached)');
  assert.equal(humanError('turn ended: aborted'), 'Turn cut off (aborted)');
  assert.equal(humanError('no output for 60s'), 'Turn cut off (no output for 60s)');
  assert.equal(humanError("reply must begin with 'PRIME-ID: fe-123'"), 'Start-up line missing (PRIME-ID: fe-123)');
  assert.equal(fixHint('Usage limit reached (resets in 1 hr)')?.action, 'model');
  assert.equal(fixHint('Turn cut off (aborted)')?.action, 'clear');
  assert.equal(until('2026-12-31T01:05:00Z', now), 'in 1 hr 20 min');

  const list = stations({
    agents: [
      { agent: 'wire', roles: [{ role: 'fe', enabled: true }], model: 'openai/gpt-5', lane: 'opencode', lane_up: true },
      { agent: 'claude', roles: [{ role: 'sr', enabled: true }], model: 'anthropic/claude-opus-5-5', lane: 'claude-cli', lane_up: true },
    ],
    context: [
      { agent: 'wire', session_id: 'ses_wire', tokens: 20_000, limit: 150_000, idle: true, last_at: '2026-12-30T23:40:00Z' },
      { agent: 'claude', session_id: 'claude-cli:claude', tokens: 66_000, limit: 150_000, idle: true, last_at: '2026-12-30T23:44:00Z' },
    ],
    drivers: [
      { name: 'claude-cli', sessions: [{ id: 'claude-cli:claude', agent: 'claude', state: 'error', alive: false, createdAt: '2026-12-30T23:36:00Z' }] },
    ],
    tickets: [
      { id: 'tkt_42', request: 'Build the new panel', state: 'open', stage: 'build', hops: [{ stage: 'build', agent: 'wire', state: 'failed', started: '2026-12-30T23:39:00Z' }] },
    ],
    limits: [
      { provider: 'openai', group: null, window: '5h', used_percent: 100, resets_at: '2026-12-31T01:15:00Z' },
    ],
    launches: [
      { id: 'ln_wire_lim', agent: 'wire', state: 'failed', session_id: 'ses_wire', ticket: 'tkt_42', started: '2026-12-30T23:39:00Z', finished: '2026-12-30T23:40:00Z', error: 'provider.quota (429): usage limit reached' },
      { id: 'ln_cl_old', agent: 'claude', state: 'failed', session_id: 'claude-cli:claude', started: '2026-12-30T23:35:00Z', finished: '2026-12-30T23:38:00Z', error: 'turn ended: failed' },
      { id: 'ln_cl_new', agent: 'claude', state: 'done', session_id: 'claude-cli:claude', started: '2026-12-30T23:42:00Z', finished: '2026-12-30T23:44:00Z' },
    ],
  }, now);
  const byId = Object.fromEntries(list.map(s => [s.id, s]));
  assert.equal(byId.wire.state, 'failed');
  assert.equal(byId.wire.issue.ticket, 'tkt_42');
  assert.equal(byId.wire.issue.ticketText, 'Build the new panel');
  assert.match(byId.wire.issue.text, /Usage limit reached \(resets in 1 hr 30 min\)/);
  assert.equal(byId.claude.state, 'idle', 'newer successful launch clears old driver error on same session');
  assert.equal(byId.claude.issue, null);
  assert.equal(byId.claude.recentFailures.length, 2);
});

test('transcript preserves failed idle turns, tokens:null stays unknown, and nowDoing resolves liveActivity by sid or ticket', () => {
  const rows = transcript([
    { type: 'idle', outcome: 'failed', error: { type: 'provider.content-filter', message: 'cyber_policy blocked' }, time: { created: 200 } },
    { type: 'assistant', content: [] },
    { type: 'user', text: 'Run gate check', time: { created: 100 } },
  ]);
  assert.deepEqual(rows.map(r => r.who), ['user', 'error']);
  assert.match(rows[1].text, /provider\.content-filter: cyber_policy blocked/);

  const now = Date.parse('2026-12-30T23:45:00Z');
  const [pm, triage] = stations({
    agents: [
      { agent: 'opencode-pm', roles: [{ role: 'pm', enabled: true }], lane: 'opencode', lane_up: true },
      { agent: 'triage', roles: [{ role: 'triage', enabled: true }], lane: 'claude-cli', lane_up: true },
    ],
    context: [
      { agent: 'opencode-pm', session_id: 'ses_g38', tokens: null, limit: 150000, idle: true, last_at: '2026-12-30T23:40:00Z' },
      { agent: 'triage', session_id: 'claude-cli:triage', tokens: 5000, limit: 150000, idle: false, last_at: '2026-12-30T23:44:00Z' },
    ],
    activeSessions: [{ id: 'ses_g37', agent: 'opencode-pm', state: 'working', location: { directory: 'C:\\work\\repo' }, time: { updated: Date.parse('2026-12-30T23:44:00Z') } }],
    liveActivity: { ses_g37: { label: 'shell: npm test', at: Date.parse('2026-12-30T23:44:30Z'), cwd: 'C:\\work\\repo', kind: 'tool' } },
    launches: [{ id: 'ln_triage', agent: 'triage', state: 'running', session_id: 'claude-cli:triage', ticket: 'tkt_99', started: '2026-12-30T23:44:00Z' }],
  }, now);
  assert.equal(pm.tokensKnown, false);
  assert.equal(pm.tokens, null);
  assert.equal(pm.working, true);
  assert.equal(pm.activeCount, 2);
  assert.equal(pm.nowDoing.label, 'shell: npm test');
  assert.equal(triage.nowDoing.label, 'working on tkt_99');
});

test('default server allows writes, and opt-in readOnly server refuses writes and relays SSE events', async t => {
  const fleet = http.createServer((req, res) => {
    if (req.url.startsWith('/events')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"n":1,"data":{"type":"session.tool.called"}}\n\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"data":[],"ok":true}');
  });
  const fleetUrl = `http://127.0.0.1:${await listen(fleet)}`;
  const liveApp = createController({ fleetUrl });
  const liveBase = `http://127.0.0.1:${await listen(liveApp)}`;
  const roApp = createController({ fleetUrl, readOnly: true });
  const roBase = `http://127.0.0.1:${await listen(roApp)}`;
  t.after(() => { for (const s of [liveApp, roApp, fleet]) { s.closeAllConnections(); s.close(); } });

  const liveMeta = await (await fetch(`${liveBase}/controller-meta`)).json();
  assert.equal(liveMeta.readOnly, false);
  const livePost = await fetch(`${liveBase}/api/agents/a/clear`, { method: 'POST', headers: { origin: liveBase, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(livePost.status, 200);

  const roMeta = await (await fetch(`${roBase}/controller-meta`)).json();
  assert.equal(roMeta.readOnly, true);
  const roPost = await fetch(`${roBase}/api/agents/a/clear`, { method: 'POST', headers: { origin: roBase, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(roPost.status, 403);

  const ac = new AbortController();
  const sse = await fetch(`${liveBase}/api/events`, { signal: ac.signal });
  assert.equal(sse.status, 200);
  const chunk = await sse.body.getReader().read();
  assert.match(Buffer.from(chunk.value).toString('utf8'), /session\.tool\.called/);
  ac.abort();
});

test('incidents aggregates launches, work_errors, escalated handshakes, and limits errors', () => {
  const now = Date.parse('2026-12-30T23:45:00Z');
  const list = incidents({
    launches: [{ id: 'l1', agent: 'triage', state: 'failed', finished: '2026-12-30T23:40:00Z', ticket: 'tkt_7', error: "reply must begin with 'PRIME-ID: ptc-123'" }],
    workLogErrors: [{ id: 'w1', kind: 'no_ack', agent: 'po-agent', at: '2026-12-30T23:42:00Z', explanation: 'session claude-cli:po-agent is busy' }],
    handshakes: [{ msg_id: 'h1', sender: 'pm', recipient: 'opencode', state: 'escalated', detail: "agent 'opencode' has no OpenCode definition in directory 'C:\\work\\repo'", topic: 'PT gate', created_at: '2026-12-30T23:39:00Z' }],
    limitsErrors: [{ provider: 'claude', error: 'no limits in the answer', at: '2026-12-30T23:43:00Z' }],
  }, now);
  assert.equal(list.length, 4);
  assert.ok(list.some(x => x.text.includes('PRIME-ID: ptc-123') && x.ticket === 'tkt_7'));
  assert.ok(list.some(x => x.text.includes("No 'opencode' definition")));
});

test('real page drops Simulate gaps, keeps controls working, attributes agy events by session id, hides 3-day-old inbox items into Inbox history, and formats quota resets', async t => {
  const now = Date.now();
  const writes = [];
  const fleet = http.createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    const urlPath = req.url.split('?')[0];
    if (req.method !== 'GET') {
      writes.push([req.method, urlPath, text ? JSON.parse(text) : null]);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    const routes = {
      '/health': { ok: true, home: 'Real page test', hub: { connected: true, head: 10 }, work_log: { rejected: 0, dropped: 0 } },
      '/agents': {
        data: [
          { agent: 'agy', roles: [{ role: 'router', enabled: true }], model: 'gemini/gemini-4-neon', lane: 'agy', lane_up: true, avatar: '/avatars/missing.jpg' },
          { agent: 'fe-agent', roles: [{ role: 'fe', enabled: true }], model: 'gemini/gemini-4-hydrogen', lane: 'agy', lane_up: true, avatar: '/avatars/missing.jpg' },
          { agent: 'anvil', roles: [{ role: 'be', enabled: true }], model: 'openai/gpt-5', lane: 'opencode', lane_up: true },
        ],
      },
      '/agents/context': {
        data: [
          { agent: 'fe-agent', session_id: 'agy:fe-1', tokens: 20_000, limit: 150_000, idle: false, last_at: new Date(now - 30_000).toISOString() },
          { agent: 'anvil', session_id: 'ses_anvil_1', tokens: 15_000, limit: 150_000, idle: false, last_at: new Date(now - 20_000).toISOString() },
        ],
      },
      '/agents/usage': { data: [] },
      '/drivers': {
        data: [{ name: 'agy', sessions: [{ id: 'agy:fe-1', agent: 'agy', title: 'inbox-fe-agent', state: 'busy' }] }],
      },
      '/sessions': {
        data: [{ id: 'agy:fe-1', agent: 'agy', title: 'agy', driver: 'agy', state: 'working', location: { directory: 'C:\\work\\app' }, time: { updated: now - 10_000 } }],
      },
      '/sessions/ses_anvil_1/messages': {
        data: [{
          type: 'assistant',
          time: { created: now - 10_000 },
          content: [{ type: 'tool', name: 'execute', state: { status: 'completed', input: { code: 'run_check()' } } }],
        }],
      },
      '/sessions/agy%3Afe-1/messages': { data: [] },
      '/agents/fe-agent/inbox': { data: [] },
      '/agents/anvil/inbox': { data: [{ id: 'q1', time: { created: now - 5_000 }, payload: { text: 'From: pm\nNext task queued' } }] },
      '/permissions': { data: [] },
      '/tickets': { data: [] },
      '/handshakes': { data: [] },
      '/launches': {
        data: [{ id: 'l_fe_fail', agent: 'fe-agent', state: 'failed', session_id: 'agy:fe-0', ticket: 'tkt_old', started: new Date(now - 3600_000).toISOString(), finished: new Date(now - 3500_000).toISOString(), error: 'turn stale: no session activity for 600s <img src=x>' }],
      },
      '/work-log': { data: [], work_errors: [] },
      '/limits': {
        data: [{ provider: 'openai', group: null, window: '5h', used_percent: 42, resets_at: new Date(now + 90 * 60_000).toISOString() }],
        warnings: [],
        errors: [],
      },
      '/events/recent': {
        head: 10,
        events: [{
          n: 10,
          at: now - 5_000,
          data: {
            type: 'driver.status',
            driver: 'agy',
            sessionID: 'agy:fe-1',
            text: 'Edit controller',
            data: { sessionUpdate: 'tool_call', name: 'edit_file', title: 'Edit controller' },
          },
        }],
      },
      '/agents/human-supervisor/inbox': {
        session_id: 'ses_human-supervisor_inbox_home',
        data: [
          { id: 'msg_3d_old', time: { created: now - 3 * 24 * 3600_000 }, payload: { text: 'From: anvil\nOld message from 3 days ago' } },
          { id: 'msg_fresh', time: { created: now - 60_000 }, payload: { text: 'From: fe-agent\nFresh message today' } },
        ],
      },
    };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(routes[urlPath] || { data: [] }));
  });

  const app = createController({ fleetUrl: `http://127.0.0.1:${await listen(fleet)}` });
  const base = `http://127.0.0.1:${await listen(app)}`;

  const intervals = [];
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  t.after(() => {
    for (const id of intervals) realClearInterval(id);
    for (const s of [app, fleet]) { s.closeAllConnections(); s.close(); }
  });

  const on = {}, elements = new Map(), dialogs = [];
  const element = () => {
    const el = {
      dataset: {}, style: {}, attrs: {}, hidden: false, innerHTML: '', textContent: '', scrollTop: 0, returnValue: '',
      classList: { add() {}, remove() {}, toggle() {} },
      contains: () => false, querySelector: () => null, querySelectorAll: () => [],
      setAttribute(k, v) { el.attrs[k] = v; }, scrollIntoView() {},
      addEventListener(type, fn) { (el._listeners[type] ||= []).push(fn); },
      showModal() {}, remove() {}, focus() {},
      getBoundingClientRect: () => ({ width: 1000, height: 600 }),
      _listeners: {},
      submit(action, values = {}) {
        el.returnValue = action;
        const formEls = new Proxy(values, { get: (obj, k) => ({ value: obj[k] ?? '', files: [] }) });
        el.querySelector = sel => (sel === 'form' ? { elements: formEls } : null);
        for (const fn of el._listeners.close || []) fn();
      },
    };
    return el;
  };
  const get = id => elements.get(id) || elements.set(id, element()).get(id);
  const realFetch = globalThis.fetch;
  const fakes = {
    document: {
      title: '', activeElement: null, hidden: true, getElementById: get, querySelector: () => null, querySelectorAll: () => [],
      addEventListener: (type, f) => { on[type] = f; }, createElement: element, body: { append: d => dialogs.push(d) },
    },
    CSS: { escape: s => String(s).replace(/[^\w-]/g, '\\$&') },
    location: { search: '', hash: '' }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem() {} },
    matchMedia: q => ({ matches: q.includes('reduced-motion') }), addEventListener() {},
    setInterval: (fn, ms) => { const id = realSetInterval(fn, ms); intervals.push(id); return id; },
    fetch: (url, init = {}) => realFetch(String(url).startsWith('/') ? base + url : url, String(url).startsWith('/') ? { ...init, headers: { ...init.headers, origin: base } } : init),
  };
  for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  await import('../public/controller.js');

  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('Simulate gaps') && !html.includes('sim-toggle'));
  assert.equal(get('ro-badge').hidden, true);

  // Needs Jay hides 3-day-old message in Inbox history and shows fresh one.
  const triage = get('triage').innerHTML;
  assert.ok(triage.includes('Fresh message today'));
  assert.ok(!triage.includes('Old message from 3 days ago'));
  assert.ok(triage.includes('open-inbox-history'));

  // Board: agy is idle (hidden from Active today, and Idle when showing Everyone), fe-agent shows Edit controller from events-recent sid, anvil shows execute: run_check() + 1 queued.
  const cardIn = (htmlStr, id) => htmlStr.split('<article ').find(c => c.includes(`data-agent="${id}"`)) || '';
  assert.equal(cardIn(get('board').innerHTML, 'agy'), '');
  assert.ok(cardIn(get('board').innerHTML, 'fe-agent').includes('Edit controller'));
  assert.ok(cardIn(get('board').innerHTML, 'anvil').includes('execute: run_check()') && cardIn(get('board').innerHTML, 'anvil').includes('1 queued'));

  on.click({ target: { closest: sel => (sel === '[data-filter]' ? { dataset: { filter: 'show', value: 'all' } } : null) } });
  assert.ok(cardIn(get('board').innerHTML, 'agy').includes('>Idle<') && !cardIn(get('board').innerHTML, 'agy').includes('active<'));

  // Select fe-agent: shows live Now doing + cleared old failure in Recent failures with hostile HTML escaped.
  on.click({ target: { closest: sel => (sel === '[data-agent]' ? { dataset: { agent: 'fe-agent' } } : null) } });
  assert.ok(get('insp-head').innerHTML.includes('Edit controller'));
  assert.ok(get('insp-feed').innerHTML.includes('Recent failures (1)'));
  assert.ok(!get('insp-feed').innerHTML.includes('<img src=x>'));
  assert.ok(get('insp-feed').innerHTML.includes('&#60;img src=x&#62;'));

  // Inbox history button opens drawer listing the 3-day-old message.
  on.click({ target: { closest: sel => (sel === '#open-inbox-history' ? { id: 'open-inbox-history' } : null) } });
  const histDlg = dialogs.at(-1);
  assert.ok(histDlg.innerHTML.includes('Old message from 3 days ago'));
  histDlg.submit('');
  await new Promise(r => setTimeout(r, 0));

  // Quota modal shows future reset time ("in 1 hr") and proper label, never "just now" or "Sent to it".
  on.click({ target: { closest: sel => (sel === '#quota-strip' ? get('quota-strip') : null) } });
  const qDlg = dialogs.at(-1);
  assert.ok(qDlg.innerHTML.includes('resets in 1 hr') && !qDlg.innerHTML.includes('just now'));
  assert.ok(qDlg.innerHTML.includes('openai · 5h') && !qDlg.innerHTML.includes('Sent to it'));
  qDlg.submit('');
  await new Promise(r => setTimeout(r, 0));

  // J/K stepping works without throwing and switches selection; controls still post writes.
  on.keydown({ key: 'j', target: {}, preventDefault() {} });
  on.keydown({ key: 'c', target: {}, preventDefault() {} });
  dialogs.at(-1).submit('clear');
  await waitFor(() => writes.length >= 1 && get('said').textContent.includes(': done'));
  assert.equal(writes[0][0], 'POST');
  assert.match(writes[0][1], /^\/agents\/[^/]+\/inbox\/clear$/);
});
