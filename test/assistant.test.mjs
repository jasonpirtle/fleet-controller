// Unit and integration tests for the multi-agent Assistant chat panel, markdown escaping, and launch polling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createController } from '../server.mjs';
import { load } from '../public/controller-api.js';
import * as A from '../public/controller-actions.js';
import { md } from '../public/controller-md.js';
import { createAssistant, renderInspectorMessages } from '../public/controller-assistant.js';

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const flush = () => new Promise(r => setTimeout(r, 0));

test('Inspector session reuses concise tool rows and never renders reasoning text', () => {
  const html = renderInspectorMessages([
    { id: 'tool-turn', type: 'assistant', content: [
      { type: 'reasoning', text: 'SECRET_REASONING' },
      { type: 'tool', id: 'tool-1', name: 'shell', state: { status: 'completed', input: { command: 'npm test' }, content: [{ text: 'lots of output' }] } },
    ], time: { created: 1, completed: 2 } },
  ], 'anvil');
  assert.match(html, /<b>shell<\/b>/);
  assert.match(html, /npm test/);
  assert.match(html, /<details class="chat-tool/);
  assert.doesNotMatch(html, /SECRET_REASONING/);
});

function createFakeFleetApi() {
  let launchCount = 0;
  let wireSession = 'ses_wire_inbox';
  const launches = new Map();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.method === 'POST' && url.pathname.endsWith('/inbox')) {
      const id = `launch_${++launchCount}`;
      launches.set(id, { state: 'done' });
      return json(200, { ok: true, launch_id: id });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/launches/')) {
      return json(200, { ok: true, data: [launches.get(decodeURIComponent(url.pathname.split('/').at(-1))) || { state: 'missing' }] });
    }
    if (req.method === 'POST' && url.pathname.endsWith('/clear')) {
      wireSession = 'ses_wire_inbox_g2';
      return json(200, { ok: true, pending: true });
    }
    if (req.method === 'GET' && url.pathname === '/agents/context') {
      return json(200, { ok: true, data: [{ agent: 'wire', session_id: wireSession }] });
    }
    return json(404, { ok: false, error: `Unexpected fake route: ${req.method} ${url.pathname}` });
  });
  return { server };
}

function makeDom() {
  const listeners = {};
  const btn = { attrs: {}, classList: { toggle() {} }, setAttribute(k, v) { this.attrs[k] = v; } };
  const badge = { hidden: true, textContent: '' };
  const shell = { classes: new Set(), classList: { toggle(c, on) { if (on) shell.classes.add(c); else shell.classes.delete(c); } } };
  const root = {
    hidden: true,
    innerHTML: '',
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    querySelector() { return this.input || null; },
    querySelectorAll: () => [],
    scrollIntoView() {},
    emit(type, ev) { for (const fn of listeners[type] || []) fn(ev); },
  };
  return { root, btn, badge, shell };
}

function makeStorage() {
  const map = new Map();
  return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
}

function station(id, extra = {}) {
  return {
    id, name: id, role: 'be', job: 'backend engineer', on: true, hasRole: true, column: 'build',
    state: 'idle', working: false, blocked: false, model: 'openai/gpt-6.2-sol', lane: 'opencode',
    session: `ses_${id}_inbox`, previous: null, tokens: 40_000, tokensKnown: true, limit: 150_000,
    today: 1000, lastAt: Date.now() - 60_000, activityAt: Date.now() - 60_000, issue: null, ...extra,
  };
}

function setupAssistant(t, opts = {}) {
  if (!globalThis.CSS) globalThis.CSS = { escape: s => String(s).replace(/[^\w-]/g, '\\$&') };
  const dom = makeDom();
  const storage = opts.storage || makeStorage();
  let stationsList = opts.stations || [station('anvil'), station('wire'), station('forge')];
  const assistant = createAssistant({
    getRoot: () => dom.root,
    getHeaderButton: () => dom.btn,
    getUnreadBadge: () => dom.badge,
    getShell: () => dom.shell,
    getStations: () => stationsList,
    getContext: opts.getContext || (() => []),
    storage,
    matchMediaFn: q => ({ matches: q.includes('min-width: 1220px') }),
    setIntervalFn: () => 0,
    clearIntervalFn() {},
    ...opts,
  });
  t.after(() => assistant.destroy());
  return { dom, storage, assistant, setStations: next => { stationsList = next; } };
}

test('Jay PA opens cp-commander directly, shows its context row, and focuses the composer', async t => {
  if (!globalThis.CSS) globalThis.CSS = { escape: s => String(s).replace(/[^\w-]/g, '\\$&') };
  const base = station('cp-commander', { session: 'stale-agent-session' });
  const contextRow = {
    agent: 'cp-commander', session_id: 'ses_jay_pa', tokens: 75_000, limit: 150_000,
    idle: true, last_at: Date.now() - 2 * 60_000,
  };
  const dom = makeDom();
  const input = { value: '', focused: false, focus() { this.focused = true; }, setSelectionRange() {} };
  dom.root.input = input;
  const requested = [], writes = [];
  const assistant = createAssistant({
    getRoot: () => dom.root,
    getHeaderButton: () => dom.btn,
    getUnreadBadge: () => dom.badge,
    getShell: () => dom.shell,
    getStations: () => [base],
    getContext: () => [contextRow],
    storage: makeStorage(),
    matchMediaFn: () => ({ matches: false }),
    loadFn: async path => {
      requested.push(path);
      return { data: [{ id: 'jay-reply', type: 'assistant', content: [{ type: 'text', text: 'Jay only reply' }], time: { created: 1, completed: 2 } }] };
    },
    sendFn: async req => { writes.push(req); return { ok: true }; },
  });
  t.after(() => assistant.destroy());

  assistant.openJayAssistant();
  await flush();
  assert.deepEqual(assistant.getState().visiblePaneIds, ['cp-commander']);
  assert.match(dom.root.innerHTML, /Jay&#39;s PA|Jay's PA/);
  assert.match(dom.root.innerHTML, /ses_jay_pa/);
  assert.match(dom.root.innerHTML, /Context 50%/);
  assert.match(dom.root.innerHTML, /Active 2 min ago/);
  assert.match(dom.root.innerHTML, /Jay only reply/);
  assert.doesNotMatch(dom.root.innerHTML, /data-agent-picker|chat-tablist|Open agent…|Side by side|Ask several/);
  assert.equal(input.focused, true);
  assert.deepEqual(requested, ['/api/sessions/ses_jay_pa/messages']);
  assert.deepEqual(writes, []);
});

test('Jay PA with a missing agent never falls back to another agent conversation', async t => {
  const writes = [];
  const { dom, assistant } = setupAssistant(t, {
    stations: [station('wire')],
    loadFn: async () => ({ data: [{ id: 'wire-secret', type: 'assistant', content: [{ type: 'text', text: 'OTHER_AGENT_SECRET' }], time: { created: 1, completed: 2 } }] }),
    sendFn: async req => { writes.push(req); return { ok: true }; },
  });
  assistant.openAgent('wire');
  await flush();
  assert.match(dom.root.innerHTML, /OTHER_AGENT_SECRET/);
  assistant.openJayAssistant();
  assert.match(dom.root.innerHTML, /Jay&#39;s PA is unavailable|Jay's PA is unavailable/);
  assert.match(dom.root.innerHTML, /cp-commander is not listed in \/api\/agents/);
  assert.doesNotMatch(dom.root.innerHTML, /OTHER_AGENT_SECRET|data-agent-picker|chat-tablist/);
  assistant.closePanel();
  assistant.openJayAssistant();
  assert.doesNotMatch(dom.root.innerHTML, /OTHER_AGENT_SECRET/);
  assert.deepEqual(writes, []);
});

test('Jay PA without a context session shows unknown usage and no stale session messages', async t => {
  const oldStation = station('cp-commander', { session: 'ses_old_jay' });
  const { dom, assistant } = setupAssistant(t, {
    stations: [oldStation],
    getContext: () => [{ agent: 'cp-commander', session_id: null, tokens: null, limit: 150_000, idle: true, last_at: null }],
    loadFn: async path => ({ data: [{ id: 'old-secret', type: 'assistant', content: [{ type: 'text', text: 'OLD_SESSION_SECRET' }], time: { created: 1, completed: 2 } }] }),
  });
  assistant.openAgent('cp-commander');
  await flush();
  assert.match(dom.root.innerHTML, /OLD_SESSION_SECRET/);
  assistant.openJayAssistant();
  assert.match(dom.root.innerHTML, /unknown/);
  assert.match(dom.root.innerHTML, /no standing session in \/api\/context/);
  assert.doesNotMatch(dom.root.innerHTML, /OLD_SESSION_SECRET|ses_old_jay/);
});

test('Jay PA open, close, reload and tab rendering perform no writes or ensure calls', async t => {
  const storage = makeStorage();
  const cp = station('cp-commander');
  const context = [{ agent: 'cp-commander', session_id: 'ses_jay_no_writes', tokens: null, limit: 150_000, idle: true, last_at: Date.now() }];
  const requested = [], writes = [];
  const options = {
    storage,
    stations: [cp],
    getContext: () => context,
    loadFn: async path => {
      requested.push(path);
      return { data: [] };
    },
    sendFn: async req => { writes.push(req); return { ok: true }; },
  };
  const first = setupAssistant(t, options);
  first.assistant.openJayAssistant();
  await flush();

  const reloaded = setupAssistant(t, options);
  reloaded.assistant.syncStations([cp]);
  await flush();
  assert.equal(reloaded.assistant.getState().isOpen, true);
  assert.equal(reloaded.assistant.getState().jayAssistantMode, true);
  assert.deepEqual(reloaded.assistant.getState().visiblePaneIds, ['cp-commander']);
  assert.doesNotMatch(reloaded.dom.root.innerHTML, /data-agent-picker|chat-tablist|data-toggle-multi|data-toggle-split/);
  first.assistant.closePanel();
  reloaded.assistant.openJayAssistant();
  reloaded.assistant.closePanel();
  assert.deepEqual(writes, []);
  assert.ok(requested.every(path => path.startsWith('/api/sessions/') && path.endsWith('/messages')));
  assert.equal(requested.some(path => path.includes('/ensure')), false);
});

test('md and assistant escape hostile agent text, unsafe links, and raw error drafts without style attributes', async t => {
  const rendered = md('Hi <img src=x onerror=alert(1)>\n[bad](javascript:alert(1))\n[ok](https://example.com)\n```html\n<script>alert(1)</script>');
  assert.ok(rendered.includes('&#60;img src=x onerror=alert(1)&#62;'));
  assert.ok(!rendered.includes('<img'));
  assert.ok(!rendered.includes('href="javascript:'));
  assert.ok(rendered.includes('href="https://example.com"'));
  assert.ok(rendered.includes('&#60;script&#62;alert(1)&#60;/script&#62;'));
  assert.ok(!rendered.includes('<script>'));

  const hostile = '<svg onload=alert(1)>';
  const anvil = station('anvil', {
    state: 'failed',
    issue: { text: `Error ${hostile}`, raw: `Raw <script>${hostile}</script>`, source: 'launch' },
  });
  const { dom, assistant } = setupAssistant(t, {
    stations: [anvil, station('wire')],
    loadFn: async () => ({
      data: [
        { id: 'm1', type: 'assistant', agent: 'anvil', content: [{ type: 'text', text: `Reply ${hostile}` }], time: { created: 100, completed: 200 } },
        { id: 'm0', type: 'user', text: 'Check status', time: { created: 50 } },
      ],
    }),
  });
  assistant.syncStations([anvil, station('wire')]);
  assistant.openAgent('anvil', { fromAction: true, prefillError: true });
  await flush();

  const chat = assistant.getState().chats.get('anvil');
  assert.ok(chat.draft.includes(hostile));
  assert.ok(dom.root.innerHTML.includes('&#60;svg onload=alert(1)&#62;'));
  assert.ok(!dom.root.innerHTML.includes('<svg onload='));
  assert.ok(!dom.root.innerHTML.includes('<script>'));
  assert.ok(!/\bstyle=/.test(dom.root.innerHTML));

  // Agent with no error opens with an empty draft box.
  assistant.openAgent('wire', { fromAction: true, prefillError: true });
  assert.equal(assistant.getState().chats.get('wire').draft, '');
});

test('late replies and SSE deltas never appear under the wrong agent or rotated session', async t => {
  let resolveSlowA;
  const slowA = new Promise(r => { resolveSlowA = r; });
  const { dom, assistant, setStations } = setupAssistant(t, {
    stations: [station('anvil'), station('wire')],
    loadFn: async path => {
      if (path.includes('ses_anvil_inbox/messages')) return slowA;
      if (path.includes('ses_anvil_inbox_g2/messages')) {
        return { data: [{ id: 'a_new', type: 'assistant', agent: 'anvil', content: [{ type: 'text', text: 'Fresh session reply' }], time: { created: 200, completed: 300 } }] };
      }
      return { data: [{ id: 'w1', type: 'assistant', agent: 'wire', content: [{ type: 'text', text: 'Wire reply' }], time: { created: 100, completed: 200 } }] };
    },
  });

  // Start loading anvil's old session, then rotate anvil to _g2 and focus wire before slowA resolves.
  assistant.openAgent('anvil');
  const nextStations = [station('anvil', { session: 'ses_anvil_inbox_g2', previous: { session_id: 'ses_anvil_inbox', tokens: 160_000 } }), station('wire')];
  setStations(nextStations);
  assistant.syncStations(nextStations);
  assistant.openAgent('wire');
  await flush();

  // Deliver slowA (late reply for old ses_anvil_inbox) AND an SSE delta for wire while anvil is secondary.
  resolveSlowA({ data: [{ id: 'a_old', type: 'assistant', agent: 'anvil', content: [{ type: 'text', text: 'LATE_OLD_ANVIL_REPLY' }], time: { created: 90, completed: 95 } }] });
  await flush();

  const anvilChat = assistant.getState().chats.get('anvil');
  const wireChat = assistant.getState().chats.get('wire');
  assert.ok(!anvilChat.messages.some(m => m.content?.[0]?.text === 'LATE_OLD_ANVIL_REPLY'));
  assert.ok(!wireChat.messages.some(m => m.content?.[0]?.text === 'LATE_OLD_ANVIL_REPLY'));
  assert.equal(anvilChat.previousSessions[0].messages[0].content[0].text, 'LATE_OLD_ANVIL_REPLY');

  // SSE delta for ses_anvil_inbox_g2 must not leak into wire.
  assistant.ingestEvent({ data: { type: 'session.text.delta', sessionID: 'ses_anvil_inbox_g2', data: { agent: 'anvil', assistantMessageID: 'a_live', delta: 'ANVIL_ONLY_STREAM' } } });
  assert.equal(wireChat.liveStream, null);
  assert.equal(anvilChat.liveStream.text, 'ANVIL_ONLY_STREAM');
  assert.ok(dom.root.innerHTML.includes('ANVIL_ONLY_STREAM'));
});

test('failed send keeps text only in conversation with Retry, busy send stays waiting, and clear/reload persist', async t => {
  const storage = makeStorage();
  const sAnvil = station('anvil');
  const sWire = station('wire', { state: 'working', working: true });
  const sForge = station('forge');
  const asks = [];
  let wireMsgs = [{ id: 'wm0', type: 'assistant', agent: 'wire', content: [{ type: 'tool', id: 't1', name: 'edit', state: { status: 'running' } }], time: { created: 50 } }];

  const { dom, assistant } = setupAssistant(t, {
    storage,
    stations: [sAnvil, sWire, sForge],
    askFn: async opts => { asks.push(opts); return { action: 'clear', values: {} }; },
    loadFn: async path => {
      if (path.includes('ses_wire_inbox/messages')) return { data: wireMsgs };
      if (path.includes('/api/launches/ln_a1')) return { data: { id: 'ln_a1', state: 'done', session_id: 'ses_anvil_inbox_g2' } };
      if (path.includes('/api/launches/ln_')) return { data: { id: 'ln_1', state: 'running' } };
      return { data: [{ id: 'm1', type: 'user', text: 'Earlier turn', time: { created: 10 } }] };
    },
    sendFn: async req => {
      if (req.path.includes('/agents/forge/')) return { ok: false, error: 'rate limit (429)' };
      if (req.path.includes('/agents/wire/inbox')) {
        wireMsgs = [{ id: 'usr_w1', type: 'user', text: req.body.text, time: { created: Date.now() } }, ...wireMsgs];
        return { ok: true, body: { ok: true, session_id: 'ses_wire_inbox', message_id: 'usr_w1', delivery: 'queue', launch_id: 'ln_w1' } };
      }
      if (req.path.includes('/agents/anvil/clear')) {
        return { ok: true, body: { ok: true, cleared: true, previous_session_id: 'ses_anvil_inbox', session_id: 'ses_anvil_inbox_g2' } };
      }
      return { ok: true, body: { ok: true, session_id: 'ses_anvil_inbox_g2', message_id: 'usr_a1', launch_id: 'ln_a1' } };
    },
  });

  // Side-by-side failed send on forge clears the draft box and leaves failed message + Retry in conversation.
  assistant.openAgent('anvil');
  assistant.openAgent('forge');
  const forgeChat = assistant.getState().chats.get('forge');
  dom.root.emit('input', { target: { matches: sel => sel === 'textarea[data-composer-agent]', dataset: { composerAgent: 'forge' }, value: 'Check retry queue' } });
  await assistant.sendToAgent('forge', forgeChat.draft);
  assert.equal(forgeChat.draft, '');
  assert.equal(forgeChat.pendingSends[0].status, 'failed');
  assert.ok(dom.root.innerHTML.includes('rate limit (429)') && dom.root.innerHTML.includes('data-retry-send="forge"'));

  // Busy wire keeps queued message marked waiting even when session transcript returns the user message while still working.
  assistant.openAgent('wire');
  await assistant.sendToAgent('wire', 'Queued ping');
  await flush();
  assert.ok(dom.root.innerHTML.includes('waiting in queue'));

  // Clear asks first and keeps old conversation above New session divider.
  await assistant.clearAgent('anvil');
  assert.match(asks[0].title, /Clear anvil/);
  const anvilChat = assistant.getState().chats.get('anvil');
  assert.equal(anvilChat.sessionId, 'ses_anvil_inbox_g2');
  assert.equal(anvilChat.previousSessions.length, 1);
  assert.ok(dom.root.innerHTML.includes('New session'));

  // Ask several shows selected count and sends separate copies showing sent, waiting (busy), and failed.
  dom.root.emit('click', { target: { closest: sel => (sel === '[data-toggle-multi]' ? {} : null) } });
  for (const id of ['anvil', 'wire', 'forge']) {
    dom.root.emit('change', { target: { matches: sel => sel === '[data-multi-pick]', dataset: { multiPick: id }, checked: true } });
  }
  dom.root.emit('input', { target: { matches: sel => sel === 'textarea[data-multi-text]', value: 'Broadcast check' } });
  assert.ok(dom.root.innerHTML.includes('3 agents selected'));
  assert.ok(dom.root.innerHTML.includes('Send to 3 agents'));
  await assistant.sendBroadcast();
  const batch = assistant.getState().multiBatches[0];
  assert.deepEqual(batch.targets.map(x => [x.agentId, x.status]), [['anvil', 'sent'], ['wire', 'waiting'], ['forge', 'failed']]);
  assert.ok(dom.root.innerHTML.includes('waiting (busy)') && dom.root.innerHTML.includes('failed: rate limit (429)'));

  // Reloading with the same storage restores open panel, tabs, and saved drafts.
  dom.root.emit('input', { target: { matches: sel => sel === 'textarea[data-composer-agent]', dataset: { composerAgent: 'anvil' }, value: 'Draft across reload' } });
  const reloaded = setupAssistant(t, { storage, stations: [sAnvil, sWire, sForge], loadFn: async () => ({ data: [] }) });
  assert.equal(reloaded.assistant.getState().isOpen, true);
  assert.deepEqual(reloaded.assistant.getState().tabOrder, ['anvil', 'forge', 'wire']);
  assert.equal(reloaded.assistant.getState().chats.get('anvil').draft, 'Draft across reload');
});

test('sample chats never read fleet-api, simulate sends locally, and ticket seats stay read-only', async t => {
  let reads = 0, sends = 0;
  const seat = station('seat:sample-api:tkt_sample1', { seat: true, workspace: 'sample-api', ticket: 'tkt_sample1' });
  const { assistant } = setupAssistant(t, {
    stations: [station('anvil'), seat],
    isSample: () => true,
    loadFn: async () => { reads++; return { data: [] }; },
    sendFn: async () => { sends++; return { ok: true, body: {} }; },
    sampleMessages: id => [{ id: `sample-${id}`, type: 'user', text: 'Sample only', time: { created: 10 } }],
  });
  assistant.openAgent('anvil');
  await flush();
  assert.equal(reads, 0);
  const simulated = await assistant.sendToAgent('anvil', 'A made-up message');
  assert.equal(simulated.sample, true);
  assert.equal(reads, 0);
  assert.equal(sends, 0);
  assert.equal(assistant.getState().chats.get('anvil').messages.length, 3);
  assistant.openAgent(seat.id);
  await flush();
  assert.equal(assistant.getState().chats.get(seat.id).messages.length, 1);
  assert.equal(await assistant.sendToAgent(seat.id, 'not allowed').then(r => r.ok), false);
  assert.match(assistant.getState().chats.get(seat.id).actionError, /read-only/i);
  assert.equal(await assistant.clearAgent(seat.id), undefined);
  assert.equal(sends, 0);
});

test('chat distinguishes a failed context read from a successful read with no session', t => {
  const noSession = station('quiet', { session: null });
  let failed = true;
  const { dom, assistant } = setupAssistant(t, {
    stations: [noSession],
    contextReadFailed: () => failed,
  });
  assistant.openAgent('quiet');
  assert.match(dom.root.innerHTML, /The session could not be read\./);
  assert.doesNotMatch(dom.root.innerHTML, /No session yet\./);
  failed = false;
  assistant.render();
  assert.match(dom.root.innerHTML, /No session yet\./);
  assert.doesNotMatch(dom.root.innerHTML, /The session could not be read\./);
});

test('permission replies stay with the requesting agent and failures retain the request', async t => {
  let allowed = null, resolved = [];
  const permission = { id: 'per_7', agent: 'anvil', sessionId: 'ses_anvil_inbox', title: 'Run npm test?' };
  const { dom, assistant } = setupAssistant(t, {
    stations: [station('anvil'), station('wire')],
    getPermissions: () => [permission],
    sendFn: async request => {
      allowed = request;
      return request.body.allow ? { ok: false, error: 'permission system unavailable' } : { ok: true, body: {} };
    },
    onPermissionResolved: id => resolved.push(id),
  });
  assistant.openAgent('anvil');
  await flush();
  assert.match(dom.root.innerHTML, /Run npm test\?/);
  assert.doesNotMatch(dom.root.innerHTML, /data-permission-agent="wire"/);
  const clickPermission = allow => dom.root.emit('click', {
    target: { closest: selector => selector === '[data-reply-permission]'
      ? { dataset: { replyPermission: 'per_7', permissionAgent: 'anvil', allow: String(allow) } }
      : null },
  });
  clickPermission(true);
  await flush();
  assert.equal(allowed.path, '/api/permissions/per_7/reply');
  assert.equal(allowed.body.allow, true);
  assert.match(dom.root.innerHTML, /permission system unavailable/);
  assert.match(dom.root.innerHTML, /Run npm test\?/);
  clickPermission(false);
  await flush();
  assert.equal(allowed.body.allow, false);
  assert.deepEqual(resolved, ['per_7']);
});

test('fake fleet-api and controller server handle load(/api/launches/:id), busy queue, and clear over HTTP', async t => {
  const fake = createFakeFleetApi({ replyDelayMs: 40, busyFinishMs: 60, streamStepMs: 10 });
  const app = createController({ fleetUrl: `http://127.0.0.1:${await listen(fake.server)}`, readOnly: false });
  const base = `http://127.0.0.1:${await listen(app)}`;
  t.after(() => { for (const s of [app, fake.server]) { s.closeAllConnections(); s.close(); } });
  const pageFetch = (p, init = {}) => fetch(base + p, { ...init, headers: { ...init.headers, origin: base } });

  const sent = await A.send(A.message('opencode-pm', 'Ping from test'), pageFetch);
  assert.equal(sent.ok, true);
  const lid = A.launchOf(sent.body);
  assert.ok(lid);
  await new Promise(r => setTimeout(r, 120));
  const launch = await load(`${base}/api/launches/${encodeURIComponent(lid)}`);
  assert.equal(launch.data?.[0]?.state, 'done');

  const busyClear = await A.send(A.clear('wire'), pageFetch);
  assert.equal(busyClear.ok, true);
  assert.equal(busyClear.body.pending, true);
  await new Promise(r => setTimeout(r, 120));
  const ctx = await load(`${base}/api/context`);
  assert.equal(ctx.data.find(x => x.agent === 'wire').session_id, 'ses_wire_inbox_g2');
});
