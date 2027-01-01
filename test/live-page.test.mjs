// Normal (non-sample) page refresh, views, Answer, Alert, tracked deduplication, and Done against a controller server + fake fleet-api.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createController } from '../server.mjs';

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
async function waitFor(check, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.ok(check(), 'condition not met before timeout');
}

test('normal page refresh loads inbox with dynamic session_id, renders all views, escapes hostile text, answers, and deletes via controller server', async t => {
  let inbox = [
    {
      id: 'msg_live_1',
      sessionID: 'ses_dynamic_99',
      time: { created: Date.now() - 120_000 },
      payload: {
        text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- r1\n---\nFrom: anvil | Topic: Check\nReady to merge?\n<img src=x onerror=alert(1)>\n[fleet-admission:11111111-1111-1111-1111-111111111111]',
      },
    },
    {
      id: 'msg_live_alert',
      time: { created: Date.now() - 60_000 },
      payload: {
        text: 'From: fleet-api\nESCALATION send_9: wire did not take up a input message.\n- intended recipient: wire (lane claude-cli)\n- original sender: opencode-pm; topic: Stuck turn',
      },
    },
    {
      id: 'msg_live_dup',
      sessionID: 'ses_dynamic_99',
      time: { created: Date.now() - 30_000 },
      payload: { text: 'From: po-agent\nShip exact SHA?' },
    },
  ];
  const reads = [];
  const writes = [];
  let failTeamRead = false, includeNewSessionMessage = false, failWireSession = false, failAgentMessage = false;
  let wireSession = 'claude-cli:wire';
  let wireRows = [{ id: 'wire-session-text', type: 'assistant', text: 'Claude lane session.' }];
  let tickets = [
    { id: 'tkt_seat_app', workspace: 'app', request: 'Fix <img src=x onerror=alert(1)>\nSecond request line\nThird request line\nFourth request line\nFifth request line', state: 'open', stage: 'build', hops: [{ stage: 'build', agent: 'fe', model: 'openai/test', session_id: 'ses_seat_app', state: 'running', started: new Date().toISOString() }] },
    { id: 'tkt_seat_docs', workspace: 'documentation-reference-architecture', request: 'Document the API', state: 'open', stage: 'test', hops: [{ stage: 'test', agent: 'fe', model: 'openai/test', session_id: 'ses_seat_docs', state: 'running', started: new Date().toISOString() }] },
    { id: 'tkt_seat_next', workspace: 'next', request: 'Continue at test', state: 'open', stage: 'test', hops: [{ stage: 'build', agent: 'fe', session_id: 'ses_seat_old', state: 'done' }, { stage: 'test', agent: 'pt', session_id: 'ses_seat_pt', state: 'running', started: new Date().toISOString() }] },
    { id: 'tkt_seat_ended', workspace: 'ended', request: 'Finished hop', state: 'open', hops: [{ agent: 'pe', session_id: 'ses_seat_ended', state: 'done' }] },
    { id: 'tkt_seat_done', workspace: 'done', request: 'Done ticket', state: 'done', hops: [{ stage: 'build', agent: 'be', session_id: 'ses_seat_done', state: 'running' }] },
    { id: 'tkt_seat_cancelled', workspace: 'cancelled', request: 'Cancelled ticket', state: 'cancelled', hops: [{ stage: 'build', agent: 'pm', session_id: 'ses_seat_cancelled', state: 'running' }] },
    { id: 'tkt_named_fe', workspace: 'named', request: 'Named agent work', state: 'open', hops: [{ stage: 'build', agent: 'fe-agent', session_id: 'ses_named_fe', state: 'running' }] },
    { id: 'tkt_blocked_seat', workspace: 'blocked', request: 'Waiting on Jay', state: 'blocked', hops: [{ stage: 'build', agent: 'fe', session_id: 'ses_blocked', state: 'failed' }] },
    { id: 'tkt_flow_live', workspace: 'flow', request: 'Test hand-back flow', from: 'claude-code-jay-session', state: 'open', hops: [
      { stage: 'plan', agent: 'pm', state: 'done', session_id: 'ses_flow_pm', started: new Date(Date.now() - 4000).toISOString() },
      { stage: 'build', agent: 'fe', state: 'done', started: new Date(Date.now() - 3000).toISOString() },
      { stage: 'test', agent: 'pt', state: 'done', started: new Date(Date.now() - 2000).toISOString() },
      { stage: 'build', agent: 'fe', state: 'running', session_id: 'ses_flow_fe', started: new Date(Date.now() - 1000).toISOString() },
    ] },
  ];
  const fleet = http.createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    const path = req.url.split('?')[0];
    if (req.method !== 'GET') {
      writes.push([req.method, path, text ? JSON.parse(text) : null]);
      if (failAgentMessage && path === '/agents/anvil/inbox') {
        res.writeHead(503, { 'content-type': 'application/json' });
        return res.end('{"error":"simulated send failure"}');
      }
      const del = /^\/sessions\/ses_dynamic_99\/inbox\/([^/]+)$/.exec(path);
      if (req.method === 'DELETE' && del) inbox = inbox.filter(x => x.id !== decodeURIComponent(del[1]));
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    reads.push(path);
    if (path === '/teams/a-team' && failTeamRead) {
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end('{"error":"team file unavailable"}');
    }
    const routes = {
      '/health': { ok: true, home: 'Live test' },
      '/agents': {
        data: [
          { agent: 'anvil', roles: [{ role: 'be', enabled: true }], model: 'openai/gpt-5', lane: 'opencode', lane_up: true },
          { agent: 'wire', roles: [{ role: 'fe', enabled: true }], model: 'anthropic/claude-sonnet-5', lane: 'claude-cli', lane_up: true },
          { agent: 'po-agent', roles: [{ role: 'po', enabled: true }], model: 'anthropic/claude-sonnet-5', lane: 'claude-cli', lane_up: true },
          { agent: 'fe-agent', roles: [{ role: 'fe', enabled: true }], model: 'openai/named-model', lane: 'opencode', lane_up: true },
        ],
      },
      '/agents/context': {
        data: [
          { agent: 'anvil', session_id: 'ses_anvil_1', tokens: 12_000, limit: 150_000, idle: false, last_at: new Date().toISOString() },
          { agent: 'wire', session_id: wireSession, tokens: 8_000, limit: 150_000, idle: true, last_at: new Date().toISOString() },
          { agent: 'fe-agent', session_id: 'ses_named_fe', tokens: 8_000, limit: 150_000, idle: false, last_at: new Date().toISOString() },
        ],
      },
      '/agents/usage': { data: [] },
      '/drivers': { data: [] },
      '/permissions': { data: [] },
      '/tickets': { data: tickets },
      '/workspaces': { data: [{ name: 'app', exists: true, git: true }, { name: 'documentation-reference-architecture', exists: true, git: true }, { name: 'next', exists: true, git: true }, { name: 'empty-project', exists: true, git: true }] },
      '/teams/a-team': { data: { name: 'a-team', source: 'aios', description: 'Test roster', seats: [{ role: 'be', pin: ['anvil'] }, { role: 'po', pin: ['po-agent'] }, { role: 'sup', pin: ['human-supervisor'] }, { role: 'empty' }] } },
      '/handshakes': {
        data: [{
          msg_id: 'send_live_dup',
          item_id: 'msg_live_dup',
          sender: 'po-agent',
          recipient: 'human-supervisor',
          state: 'sent',
          topic: 'Ship exact SHA?',
          created_at: Date.now() - 30_000,
        }, {
          msg_id: 'send_live_unresolved',
          item_id: 'msg_missing_payload',
          sender: 'anvil',
          recipient: 'wire',
          state: 'sent',
          topic: 'ln_missing_launch',
          created_at: Date.now() - 10_000,
        }, {
          msg_id: 'send_live_old_row',
          item_id: 'msg_absent_old_row',
          sender: 'forge',
          recipient: 'wire',
          state: 'sent',
          topic: 'Older than six hours',
          created_at: Date.now() - 7 * 3600_000,
        }, {
          msg_id: 'send_live_lch',
          item_id: 'lch_demo',
          session_id: 'ses_anvil_1',
          sender: 'anvil',
          recipient: 'wire',
          state: 'sent',
          topic: 'send-114db0f9',
          created_at: Date.now() - 3_000,
        }, {
          msg_id: 'send_live_session',
          item_id: 'item_session_hit',
          session_id: 'ses_anvil_1',
          sender: 'anvil',
          recipient: 'wire',
          state: 'sent',
          topic: 'send-44ab21',
          created_at: Date.now() - 2_000,
        }, {
          msg_id: 'send_live_old',
          item_id: 'msg_absent_old',
          sender: 'wire',
          recipient: 'anvil',
          state: 'sent',
          topic: 'Older update',
          created_at: Date.now() - 40_000,
        }, {
          msg_id: 'send_live_resolved',
          item_id: 'msg_live_dup',
          sender: 'wire',
          recipient: 'anvil',
          state: 'sent',
          topic: 'm4',
          created_at: Date.now() - 20_000,
        }],
      },
      '/sessions/ses_anvil_1/messages': { data: [
        ...(includeNewSessionMessage ? [{ id: 'item_session_new', type: 'assistant', text: 'A newer live reply.' }] : []),
        { id: 'item_session_hit', type: 'user', text: 'Full text read from the session by item_id.' },
      ] },
      '/launches/lch_demo': { data: { id: 'lch_demo', text: 'Full request read from the launch record.' } },
      '/agents/human-supervisor/inbox': { session_id: 'ses_dynamic_99', data: inbox },
    };
    if (path === `/sessions/${encodeURIComponent(wireSession)}/messages`) routes[path] = { data: wireRows };
    if (path === '/sessions/ses_wire_fail/messages' && failWireSession) {
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'unknown gemini session agy:62377877-raw-driver-detail' }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(routes[path] || { data: [] }));
  });
  const app = createController({ fleetUrl: `http://127.0.0.1:${await listen(fleet)}` });
  const base = `http://127.0.0.1:${await listen(app)}`;

  const intervals = [];
  const intervalFns = [];
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  t.after(() => {
    for (const id of intervals) realClearInterval(id);
    for (const s of [app, fleet]) { s.closeAllConnections(); s.close(); }
  });

  const on = {}, globalOn = {}, elements = new Map(), dialogs = [], storage = new Map();
  let activeInspectorInput = null;
  const element = () => {
    const el = {
      dataset: {}, style: {}, innerHTML: '', textContent: '', scrollTop: 0, returnValue: '',
      classList: { add() {}, remove() {}, toggle() {} },
      contains: () => false, querySelector: () => null, querySelectorAll: () => [], _attrs: {}, setAttribute(name, value) { this._attrs[name] = value; }, getAttribute(name) { return this._attrs[name] ?? null; }, scrollIntoView() {},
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
      title: '', activeElement: null, hidden: true,
      getElementById: id => id === 'inspector-message' && get('insp-feed').innerHTML.includes('id="inspector-message"') ? activeInspectorInput : get(id),
      querySelector: sel => (sel === '.inspector' ? element() : null), querySelectorAll: () => [],
      addEventListener: (type, f) => { on[type] = f; }, createElement: element, body: { append: d => dialogs.push(d) },
    },
    CSS: { escape: s => String(s).replace(/[^\w-]/g, '\\$&') },
    MouseEvent: class MouseEvent {},
  location: { search: '', hash: '#activity', href: 'http://localhost/#activity', assigned: '', assign(url) { this.assigned = url; } }, history: { replaceState() {} }, localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
     matchMedia: q => ({ matches: q.includes('reduced-motion') }), addEventListener: (type, fn) => { globalOn[type] = fn; },
     setInterval: (fn, ms) => { intervalFns.push(fn); const id = realSetInterval(fn, ms); intervals.push(id); return id; },
    fetch: (url, init = {}) => realFetch(String(url).startsWith('/') ? base + url : url, String(url).startsWith('/') ? { ...init, headers: { ...init.headers, origin: base } } : init),
  };
  for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  await import('../public/controller.js');
  assert.equal(get('test-mode').getAttribute('aria-checked'), 'false');
  assert.equal(get('test-banner').hidden, true);
  on.click({ target: { closest: sel => sel === '#open-palette' ? {} : null } });
  assert.ok(get('palette-list').innerHTML.includes('Turn on Test mode'));
  on.click({ target: { closest: sel => sel === '#test-mode' ? {} : null } });
  assert.equal(fakes.location.assigned, '/?sample=#activity');
  assert.ok(reads.includes('/agents/human-supervisor/inbox'));
  assert.equal(intervals.length, 2);
  assert.equal(fakes.document.title, '(4) Fleet Controller');
  assert.equal(get('connection').textContent, 'Connected');
  assert.ok(get('triage').innerHTML.includes('Needs Jay <span class="count-pill">4</span>'));
  assert.equal(get('triage').innerHTML.split('data-need="tkt_blocked_seat"').length - 1, 1);
  assert.ok(get('triage').innerHTML.includes('Ready to merge?'));
  assert.ok(!get('triage').innerHTML.includes('Fleet rules (FLEET.md'));
  assert.ok(!get('triage').innerHTML.includes('fleet-admission'));
  assert.equal(get('triage').innerHTML.split('Ship exact SHA?').length - 1, 2);

  // Board, Topology, and Activity all draw cleanly on normal-mode data.
  on.keydown({ key: '1', target: {}, preventDefault() {} });
  const boardCard = id => get('board').innerHTML.split('<article ').find(x => x.includes(`data-agent="${id}"`)) || '';
  const topologyNode = id => {
    const html = get('topo').innerHTML, at = html.indexOf(`data-agent="${id}"`);
    const start = html.lastIndexOf('<g class="t-node', at), end = html.indexOf('</g>', at);
    return start < 0 || end < 0 ? '' : html.slice(start, end + 4);
  };
  const longWorkspace = 'documentation-reference-architecture';
  const appSeat = 'seat:app:tkt_seat_app', docsSeat = `seat:${encodeURIComponent(longWorkspace)}:tkt_seat_docs`, nextSeat = 'seat:next:tkt_seat_next';
  const press = key => on.keydown({ key, target: {}, preventDefault() {} });
  assert.ok(get('board').innerHTML.includes('data-agent="anvil"'));
  press('2');
  on.click({ target: { closest: selector => selector === '[data-topo-lens]' ? { dataset: { topoLens: 'map' } } : null } });
  const filterOrder = ['working', 'active', 'project', 'ateam', 'all'];
  const boardFilters = get('show-chips').innerHTML, topoFilters = get('topo-agent-filters').innerHTML;
  const orderIndexes = filterOrder.map(id => boardFilters.indexOf(`id="board-filter-${id}"`));
  assert.deepEqual(orderIndexes, [...orderIndexes].sort((a, b) => a - b));
  for (const id of filterOrder) {
    assert.ok(boardFilters.includes(`id="board-filter-${id}"`) && boardFilters.includes('filter-count'));
    assert.ok(topoFilters.includes(`id="topology-filter-${id}"`));
  }
  assert.match(boardFilters, /class="chip active" id="board-filter-active"/);
  assert.ok(boardFilters.includes('empty-project'));
  press('1');
  const initialWorking = get('tally').textContent, initialNeeds = get('triage').innerHTML;
  const chooseFilter = value => on.click({ target: { closest: sel => sel === '[data-filter]' ? { dataset: { filter: 'show', value } } : null } });
  const chooseProject = value => on.change({ target: { closest: sel => sel === '[data-project-filter]' ? { value } : null } });
  chooseFilter('working');
  assert.match(get('show-chips').innerHTML, /class="chip active" id="board-filter-working"/);
  press('2');
  on.click({ target: { closest: selector => selector === '[data-topo-lens]' ? { dataset: { topoLens: 'map' } } : null } });
  assert.match(get('topo-agent-filters').innerHTML, /class="chip active" id="topology-filter-working"/);
  assert.match(get('board').innerHTML, /seat:app:tkt_seat_app/);
  assert.match(get('topo').innerHTML, /seat:app:tkt_seat_app/);
  assert.equal(get('tally').textContent, initialWorking);
  assert.equal(get('triage').innerHTML, initialNeeds);
  press('1');
  chooseProject('app');
  assert.match(get('board').innerHTML, /seat:app:tkt_seat_app/);
  assert.doesNotMatch(get('board').innerHTML, /seat:documentation-reference-architecture:tkt_seat_docs/);
  assert.match(get('show-chips').innerHTML, /class="chip active" id="board-filter-project"/);
  press('2');
  on.click({ target: { closest: selector => selector === '[data-topo-lens]' ? { dataset: { topoLens: 'map' } } : null } });
  assert.match(get('topo-agent-filters').innerHTML, /class="chip active" id="topology-filter-project"/);
  assert.ok(topologyNode(appSeat));
  assert.equal(topologyNode(docsSeat), '');
  assert.ok(storage.get('fleet-controller-agent-filter') === 'project' && storage.get('fleet-controller-agent-project') === 'app');
  assert.equal(get('tally').textContent, initialWorking);
  assert.equal(get('triage').innerHTML, initialNeeds);
  chooseProject('empty-project');
  press('1');
  assert.match(get('board').innerHTML, /No agents are on open tickets in empty-project/);
  press('2');
  assert.match(get('topo').innerHTML, /Idle · 0/);
  assert.match(get('topo').innerHTML, /aria-label="Jay, Requests and answers"/);
  chooseFilter('ateam');
  assert.ok(topologyNode('anvil'));
  assert.equal(topologyNode('wire'), '');
  press('1');
  assert.match(get('show-chips').innerHTML, /class="chip active" id="board-filter-ateam"/);
  assert.match(get('show-chips').innerHTML, /A-TEAM <span class="filter-count">2<\/span>/);
  assert.match(get('board').innerHTML, /data-agent="anvil"/);
  assert.doesNotMatch(get('board').innerHTML, /data-agent="wire"/);
  assert.match(get('triage').innerHTML, /data-need="msg_live_alert"/);
  on.click({ target: { closest: sel => sel === '[data-need]' ? { dataset: { need: 'msg_live_alert' } } : null } });
  dialogs.at(-1).submit('select');
  await waitFor(() => get('insp-head').innerHTML.includes('wire'));
  on.keydown({ key: 'k', ctrlKey: true, target: {}, preventDefault() {} });
  assert.ok(get('palette-list').innerHTML.includes('wire'));
  on.keydown({ key: 'Escape', target: {}, preventDefault() {} });
  assert.equal(get('tally').textContent, initialWorking);
  assert.equal(get('triage').innerHTML, initialNeeds);
  chooseFilter('active');
  assert.match(get('board').innerHTML, /seat:app:tkt_seat_app/);
  failTeamRead = true;
  fakes.document.hidden = false;
  intervalFns[0]();
  await waitFor(() => get('show-chips').innerHTML.includes('A-TEAM unavailable'));
  assert.match(get('show-chips').innerHTML, /disabled title="A-TEAM roster could not be loaded"/);
  assert.ok(get('board').innerHTML.includes('data-agent="anvil"'));
  failTeamRead = false;
  fakes.document.hidden = true;
  chooseFilter('active');
  press('1');
  for (const [seat, workspace, stage, ticket] of [
    [appSeat, 'app', 'build', 'tkt_seat_app'], [docsSeat, longWorkspace, 'test', 'tkt_seat_docs'], [nextSeat, 'next', 'test', 'tkt_seat_next'],
  ]) {
    const html = boardCard(seat);
    assert.ok(html.includes('class="card') && html.includes('is-working'));
    assert.ok(html.includes(`Project:</span> ${workspace}`) && html.includes(`Stage:</span> ${stage}`));
    assert.ok(html.includes(ticket));
  }
  assert.ok(!boardCard('seat:ended:tkt_seat_ended') && !boardCard('seat:done:tkt_seat_done') && !boardCard('seat:cancelled:tkt_seat_cancelled'));
  assert.match(boardCard('seat:app:tkt_seat_app'), /&#60;img src=x onerror=alert\(1\)&#62;/);
  assert.ok(!boardCard('seat:app:tkt_seat_app').includes('<img src=x'));
  assert.ok(boardCard('fe-agent').includes('tkt_named_fe'));
  assert.ok(!boardCard('fe-agent').includes('tkt_seat_app'));
  assert.match(get('tally').textContent, /^6 working/);
  on.keydown({ key: '2', target: {}, preventDefault() {} });
  on.click({ target: { closest: selector => selector === '[data-topo-lens]' ? { dataset: { topoLens: 'map' } } : null } });
  assert.ok(get('topo').innerHTML.includes('<svg viewBox='));
  assert.match(get('topo').innerHTML, /<svg viewBox="0 0 \d+ \d+" id="topoSvg" width="\d+" height="\d+"/);
  assert.match(get('topo').innerHTML, /class="t-avatar-circle"[^>]*r="[3-6]\d"/);
  assert.doesNotMatch(get('topo').innerHTML, /class="t-col"/);
  assert.match(get('topo').innerHTML, /t-key-item[^]*>Support/);
  for (const [seat, workspace] of [[appSeat, 'app'], [docsSeat, longWorkspace], [nextSeat, 'next']]) {
    const html = topologyNode(seat);
    assert.ok(html.includes(`data-agent="${seat}"`));
    assert.ok(html.includes('class="t-circle-name"'));
    const accessible = html.match(/aria-label="([^"]*)"/)?.[1] || '';
    assert.ok(accessible.includes(workspace), 'full project remains accessible');
    assert.ok(accessible.includes(seat === docsSeat ? 'tkt_seat_docs' : seat === appSeat ? 'tkt_seat_app' : 'tkt_seat_next'), 'full ticket remains accessible');
    assert.ok(html.includes(`<title>`) && html.includes(`${workspace}, tkt_`), 'full project and ticket remain in the tooltip');
    assert.doesNotMatch(html, /class="t-circle-ticket"/, 'ticket ID is not drawn under a circle');
    assert.ok(get('topo').innerHTML.includes('class="t-branch-meta"'), 'project and stage are shown above ticket branches');
  }
  assert.notEqual(topologyNode(appSeat), topologyNode(docsSeat));
  assert.ok(get('topo').innerHTML.includes('tkt_seat_app'));
  assert.match(get('topo').innerHTML, /aria-label="Communication line key"/);
  assert.match(get('topo').innerHTML, /Sent back/);
  assert.match(get('topo').innerHTML, /data-line-color="#38bdf8"/);
  assert.match(get('topo').innerHTML, /data-line-color="#a78bfa"/);
  assert.match(get('topo').innerHTML, /data-fill="#38bdf8"/);
  assert.match(get('topo').innerHTML, /data-fill="#a78bfa"/);
  assert.match(get('topo').innerHTML, /t-branch-number[^]*tkt_seat_app/);
  assert.doesNotMatch(get('topo').innerHTML, /<text class="t-branch-number"/, 'ticket metadata shares one heading line');
  assert.match(topologyNode(appSeat), /class="t-initials"[^>]*>Build<\/text>/, 'ticket circles show their stage word');
  assert.match(topologyNode('seat:ended:tkt_seat_ended:pe'), /class="t-initials"[^>]*>PE<\/text>/, 'unstaged ticket agents show initials');
  assert.match(get('topo').innerHTML, /class="t-initials"[^>]*>Ask<\/text>/, 'Jay circle says Ask');
  assert.ok(get('topo').innerHTML.indexOf('t-comm-key') < get('topo').innerHTML.indexOf('<svg'), 'line key occupies its own row outside the map drawing');
  const flowHtml = get('topo').innerHTML;
  assert.ok(flowHtml.includes('seat:flow:tkt_flow_live'));
  assert.ok(flowHtml.includes('Done'));
  assert.ok(flowHtml.includes('sender: claude-code-jay-session'));
  assert.match(flowHtml, /class="t-edge ticket return dash/);
  assert.match(flowHtml, /class="t-edge ticket[^"]*newest/);
  assert.equal((flowHtml.match(/class="t-edge ticket/g) || []).length >= 4, true);
  const chooseTopo = value => on.click({ target: { closest: sel => sel === '[data-filter]' ? { dataset: { filter: 'topo', value } } : null } });
  chooseTopo('ticket');
  assert.ok((get('topo').innerHTML.match(/class="t-edge ticket/g) || []).length >= 4);
  assert.equal((get('topo').innerHTML.match(/class="t-edge msg/g) || []).length, 0);
  chooseTopo('msg');
  assert.equal((get('topo').innerHTML.match(/class="t-edge ticket/g) || []).length, 0);
  assert.doesNotMatch(get('topo').innerHTML, /class="t-branch-edge"/);
  assert.equal((get('topo').innerHTML.match(/class="t-edge msg/g) || []).length, 0, 'messages without a safe in-use path are omitted from the map');
  chooseTopo('all');
  const ticketLineKey = get('topo').innerHTML.match(/data-handoff="([^"]*tkt_seat_app[^"]*)"/)?.[1].replaceAll('&#62;', '>').replaceAll('&#60;', '<');
  assert.ok(ticketLineKey, 'ticket line has a keyboard-operable detail target');
  const fakeHandoff = { dataset: { handoff: ticketLineKey }, focus() {}, closest: () => null };
  on.click({ target: { closest: sel => sel === '[data-handoff]' ? fakeHandoff : null } });
  assert.equal(get('handoff-detail').hidden, false, `opened ${ticketLineKey}`);
  assert.match(get('handoff-detail').innerHTML, /Ticket details/);
  assert.match(get('handoff-detail').innerHTML, /Fix &#60;img src=x onerror=alert\(1\)&#62;/);
  assert.match(get('handoff-detail').innerHTML, /tkt_seat_app/);
  assert.match(get('handoff-detail').innerHTML, /Show all/);
  const showAll = { dataset: { handoffShowAll: 'tkt_seat_app:0' } };
  on.click({ target: { closest: sel => sel === '#handoff-detail' ? {} : sel === '[data-handoff-show-all]' ? showAll : null } });
  assert.match(get('handoff-detail').innerHTML, /Fifth request line/);
  assert.equal(writes.length, 0, 'opening a hand-off only reads data');
  const beforeRefreshReads = reads.length;
  fakes.document.hidden = false;
  intervalFns[0]();
  await waitFor(() => reads.length > beforeRefreshReads);
  assert.equal(get('handoff-detail').hidden, false, 'refresh keeps the selected detail open');
  assert.match(get('handoff-detail').innerHTML, /tkt_seat_app/);
  const messageKey = get('topo').innerHTML.match(/data-handoff="([^"]*anvil[^"]*wire[^"]*message[^"]*)"/)?.[1].replaceAll('&#62;', '>').replaceAll('&#60;', '<');
  if (messageKey) {
    on.click({ target: { closest: sel => sel === '[data-handoff]' ? { dataset: { handoff: messageKey }, focus() {}, closest: () => null } : null } });
    await waitFor(() => get('handoff-detail').innerHTML.includes('Full text read from the session by item_id.'));
    assert.match(get('handoff-detail').innerHTML, /Full text read from the session by item_id/);
    const resolvedKey = get('topo').innerHTML.match(/data-handoff="([^"]*wire[^"]*anvil[^"]*message[^"]*)"/)?.[1].replaceAll('&#62;', '>').replaceAll('&#60;', '<');
    if (resolvedKey) {
      on.click({ target: { closest: sel => sel === '[data-handoff]' ? { dataset: { handoff: resolvedKey }, focus() {}, closest: () => null } : null } });
      assert.match(get('handoff-detail').innerHTML, /Ship exact SHA\?/);
      assert.match(get('handoff-detail').innerHTML, /Hand-offs \(2\)/);
      const listedTimes = [...get('handoff-detail').innerHTML.matchAll(/<time datetime="([^"]+)"/g)].map(m => Date.parse(m[1]));
      assert.equal(listedTimes.length, 2);
      assert.ok(listedTimes[0] > listedTimes[1], 'a grouped line lists newest hand-off first');
    }
  }
  on.keydown({ key: 'Escape', target: {}, preventDefault() {} });
  assert.equal(get('handoff-detail').hidden, true);
  press('3');
  assert.match(get('activity').innerHTML, /tkt_seat_app/);
  assert.match(get('activity').innerHTML, /data-handoff=/);
  assert.match(get('activity').innerHTML, /data-text-color="#38bdf8"/);
  assert.match(get('activity').innerHTML, /Sent back/);
  assert.match(get('activity').innerHTML, /Message, click to read/);
  assert.doesNotMatch(get('activity').innerHTML, /send-114db0f9/);
  const clickActivityMove = (id, agent) => {
    const rowHtml = get('activity').innerHTML.match(new RegExp(`<div class="act-row"[^>]*data-handoff="([^"]*)"[^>]*data-handoff-move="${id}"[^>]*>`));
    assert.ok(rowHtml, `activity row ${id} is actionable`);
    const key = rowHtml[1].replaceAll('&#62;', '>').replaceAll('&#60;', '<').replaceAll('&#58;', ':');
    const row = { dataset: { agent } };
    const target = { dataset: { handoff: key, handoffMove: id }, focus() {}, closest: selector => selector === '.act-row' ? row : null };
    on.click({ target: { closest: selector => selector === '[data-handoff]' ? target : null } });
  };
  clickActivityMove('send_live_old:anvil', 'anvil');
  assert.match(get('handoff-detail').innerHTML, /Topic: Older update/);
  assert.doesNotMatch(get('handoff-detail').innerHTML, /Ship exact SHA/);
  clickActivityMove('send_live_old_row:wire', 'wire');
  assert.match(get('handoff-detail').innerHTML, /Topic: Older than six hours/);
  clickActivityMove('send_live_lch:wire', 'wire');
  await waitFor(() => get('handoff-detail').innerHTML.includes('Full request read from the launch record.'));
  assert.ok(reads.includes('/launches/lch_demo'), 'launch item IDs are resolved through the launch read');
  assert.match(get('handoff-detail').innerHTML, /Full request read from the launch record/);
  assert.doesNotMatch(get('handoff-detail').innerHTML, /send-114db0f9/);
  const activityTicket = get('activity').innerHTML.match(/<div class="act-row"[^>]*data-handoff="([^"]*tkt_seat_app[^"]*)"[^>]*data-focus="row-[^"]*"[^>]*>/);
  assert.ok(activityTicket, 'ticket activity row has detail action');
  const activityKey = activityTicket[1].replaceAll('&#62;', '>').replaceAll('&#60;', '<');
  const activityRow = { dataset: { agent: 'seat:app:tkt_seat_app' } };
  const ticketActivityTarget = { dataset: { handoff: activityKey, handoffMove: 'tkt_seat_app:0' }, focus() {}, closest: child => child === '.act-row' ? activityRow : null };
  on.click({ target: { closest: sel => sel === '[data-handoff]' ? ticketActivityTarget : null } });
  assert.ok(get('insp-head').innerHTML.includes('fe'), 'Activity click still selects its ticket agent');
  assert.match(get('handoff-detail').innerHTML, /Ticket details/);
  assert.match(get('handoff-detail').innerHTML, /From<\/dt><dd>Jay/);
  assert.match(get('handoff-detail').innerHTML, /To<\/dt><dd>fe \(frontend engineer\)/);
  assert.doesNotMatch(get('handoff-detail').innerHTML, /seat:app:tkt_seat_app/);
  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: 'seat:flow:tkt_flow_live:pm' } } : null } });
  assert.match(get('insp-feed').innerHTML, /Read its conversation/);
  assert.doesNotMatch(get('dock').innerHTML, /data-do="stop"/);
  on.keydown({ key: 'k', ctrlKey: true, target: {}, preventDefault() {} });
  assert.ok(get('palette-list').innerHTML.includes('fe — app · tkt_seat_app'));
  on.keydown({ key: 'Escape', target: {}, preventDefault() {} });

  const keyboardTarget = {
    matches: selector => selector === '[role="button"]',
    dispatchEvent() { on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: appSeat } } : null } }); },
  };
  on.keydown({ key: 'Enter', target: keyboardTarget, preventDefault() {} });
  assert.match(get('insp-head').innerHTML, /Project: app/);
  assert.match(get('insp-head').innerHTML, /Ticket: tkt_seat_app/);
  assert.match(get('dock').innerHTML, /data-do="stop"/);
  assert.doesNotMatch(get('dock').innerHTML, /data-do="(?:message|clear|start|model|bench|help|context)"/);
  assert.match(get('insp-feed').innerHTML, /data-do="read"/);
  assert.ok(!reads.some(path => path.includes('/agents/seat%3A') || path === '/agents/fe/inbox'));
  on.click({ target: { closest: sel => sel === '[data-do]' ? { dataset: { do: 'read' } } : null } });
  await waitFor(() => reads.includes('/sessions/ses_seat_app/messages'));
  assert.equal(writes.length, 0);
  on.keydown({ key: '3', target: {}, preventDefault() {} });
  assert.ok(get('activity').innerHTML.includes('po-agent'));
  on.keydown({ key: '1', target: {}, preventDefault() {} });

  // Open inbox item: hostile text is escaped, Answer and Done are offered.
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_live_1' } } : null) } });
  const dlg1 = dialogs.at(-1);
  assert.ok(dlg1.innerHTML.includes('&#60;img src=x onerror=alert(1)&#62;'));
  assert.ok(!dlg1.innerHTML.includes('<img src=x'));
  assert.ok(dlg1.innerHTML.includes('value="answer"') && dlg1.innerHTML.includes('value="done"'));
  dlg1.submit('answer', { text: 'Yes, merge it.' });
  await waitFor(() => writes.length >= 1 && get('said').textContent.includes('Answer anvil: done'));
  assert.deepEqual(writes[0], ['POST', '/agents/anvil/inbox', { text: 'Yes, merge it.', from: 'human-supervisor', track: true }]);

  // Mark inbox item Done via dynamic session_id.
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_live_1' } } : null) } });
  dialogs.at(-1).submit('done');
  await waitFor(() => writes.length >= 2 && fakes.document.title === '(3) Fleet Controller');
  assert.deepEqual(writes[1], ['DELETE', '/sessions/ses_dynamic_99/inbox/msg_live_1', null]);
  assert.ok(!get('triage').innerHTML.includes('msg_live_1'));

  // Alert uses fallback inboxSessionId when item omits sessionID, offers Select wire + Done, no Answer.
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_live_alert' } } : null) } });
  const alertDlg = dialogs.at(-1);
  assert.ok(!alertDlg.innerHTML.includes('value="answer"'));
  assert.ok(alertDlg.innerHTML.includes('Select wire') && alertDlg.innerHTML.includes('value="done"'));
  alertDlg.submit('select');
  await waitFor(() => get('insp-head').innerHTML.includes('wire'));

  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_live_alert' } } : null) } });
  dialogs.at(-1).submit('done');
  await waitFor(() => writes.length >= 3 && fakes.document.title === '(2) Fleet Controller');
  assert.deepEqual(writes[2], ['DELETE', '/sessions/ses_dynamic_99/inbox/msg_live_alert', null]);
  assert.ok(!get('triage').innerHTML.includes('msg_live_alert'));

  // Tracked duplicate item Done sends DELETE + handshake ack and reaches zero waiting.
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_live_dup' } } : null) } });
  dialogs.at(-1).submit('done');
  await waitFor(() => writes.length >= 5 && fakes.document.title === '(1) Fleet Controller');
  assert.ok(writes.some(([m, p]) => m === 'DELETE' && p === '/sessions/ses_dynamic_99/inbox/msg_live_dup'));
  assert.ok(writes.some(([m, p, b]) => m === 'POST' && p === '/handshakes/send_live_dup/ack' && b?.agent === 'human-supervisor'));
  assert.ok(get('triage').innerHTML.includes('Needs Jay <span class="count-pill">1</span>'));
  assert.equal(get('triage').innerHTML.split('data-need="tkt_blocked_seat"').length - 1, 1);

  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: appSeat } } : null } });
  assert.match(get('insp-feed').innerHTML, /Context used[\s\S]*not known/);
  assert.match(get('insp-feed').innerHTML, /Working directory: not known/);
  assert.match(get('insp-head').innerHTML, /Project: app · Ticket: tkt_seat_app · Stage:/);
  assert.match(get('dock').innerHTML, /disabled title="This action is unavailable for a ticket seat"/);
  assert.match(get('dock').innerHTML, /Unavailable for ticket seats/);
  on.click({ target: { closest: sel => sel === '[data-do]' ? { dataset: { do: 'stop' } } : null } });
  dialogs.at(-1).submit('stop');
  await waitFor(() => writes.some(([method, path]) => method === 'POST' && path === '/sessions/ses_seat_app/interrupt'));
  assert.ok(!writes.some(([, path]) => path.includes('/agents/fe/')));

  const writesBeforeSessionTab = writes.length;
  on.click({ target: { closest: sel => sel === '[data-inspector-tab]' ? { dataset: { inspectorTab: 'session' } } : null } });
  assert.match(get('insp-head').innerHTML, /aria-selected="true" data-inspector-tab="session"/);
  assert.equal(storage.get('fleet-controller-inspector-tab'), 'session');
  assert.match(get('insp-feed').innerHTML, /ticket session is read-only/);
  assert.doesNotMatch(get('insp-feed').innerHTML, /data-inspector-message=/);
  assert.match(get('insp-feed').innerHTML, /Open in Helm/);
  const refreshReads = reads.length;
  intervalFns[0]();
  await waitFor(() => reads.length > refreshReads);
  assert.match(get('insp-head').innerHTML, /aria-selected="true" data-inspector-tab="session"/, 'chosen tab persists across refresh');
  assert.match(get('dock').innerHTML, /data-stop-session="ses_seat_app"/);
  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: 'anvil' } } : null } });
  assert.match(get('insp-head').innerHTML, /aria-selected="true" data-inspector-tab="session"/, 'chosen tab persists when another agent is selected');
  assert.match(get('insp-feed').innerHTML, /Loading…/, 'a new session starts with an explicit loading state');
  await waitFor(() => get('insp-feed').innerHTML.includes('Full text read from the session by item_id.'));
  assert.match(get('insp-feed').innerHTML, /http:\/\/127\.0\.0\.1:8840\/#s=ses_anvil_1/);
  assert.match(get('insp-feed').innerHTML, /data-inspector-message="anvil"/);
  assert.match(get('insp-feed').innerHTML, /Full text read from the session by item_id/);
  assert.equal(writes.length, writesBeforeSessionTab, 'opening sessions does not send an agent message');
  includeNewSessionMessage = true;
  const sessionLogs = new Map();
  const sessionLog = id => {
    if (!sessionLogs.has(id)) sessionLogs.set(id, { dataset: { sessionId: id }, scrollTop: 0, scrollHeight: 700, clientHeight: 100 });
    return sessionLogs.get(id);
  };
  const focusinCursorPositions = [];
  const inspectorInput = {
    id: 'inspector-message', value: 'half written message', selectionStart: 5, selectionEnd: 5,
    dataset: { inspectorMessageInput: 'anvil' },
    focus() {
      this.value = '';
      this.selectionStart = this.selectionEnd = 0;
      focusinCursorPositions.push(0);
      fakes.document.activeElement = this;
      on.focusin({ target: this });
    },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    closest(sel) { return sel === '[data-inspector-message-input]' ? this : null; },
  };
  const wireInput = {
    id: 'inspector-message',
    value: '', selectionStart: 0, selectionEnd: 0,
    dataset: { inspectorMessageInput: 'wire' },
    focus() {
      this.value = '';
      this.selectionStart = this.selectionEnd = 0;
      focusinCursorPositions.push(0);
      fakes.document.activeElement = this;
      on.focusin({ target: this });
    },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    closest(sel) { return sel === '[data-inspector-message-input]' ? this : null; },
  };
  const inputs = { anvil: inspectorInput, wire: wireInput };
  let selectedForInspector = 'anvil', sessionVisible = true;
  get('insp-feed').querySelector = selector => {
    if (selector === '.insp-session-log') {
      const id = /data-session-id="([^"]+)"/.exec(get('insp-feed').innerHTML)?.[1];
      return id ? sessionLog(id) : null;
    }
    if (selector === '[data-inspector-message-input]' && sessionVisible) {
      activeInspectorInput = inputs[selectedForInspector];
      return activeInspectorInput;
    }
    return null;
  };
  get('insp-feed').contains = target => target === activeInspectorInput;
  activeInspectorInput = inspectorInput;
  const anvilLog = sessionLog('ses_anvil_1');
  anvilLog.scrollTop = 25;
  fakes.document.activeElement = inspectorInput;
  on.input({ target: inspectorInput });
  assert.equal(inspectorInput.value, 'half written message');
  const priorSessionReads = reads.filter(path => path === '/sessions/ses_anvil_1/messages').length;
  const realNow = Date.now;
  const focusinsBeforeMessageRefresh = focusinCursorPositions.length;
  Date.now = () => realNow() + 6000;
  intervalFns[0]();
  await waitFor(() => reads.filter(path => path === '/sessions/ses_anvil_1/messages').length > priorSessionReads);
  // The live details read this session too, before the redraw that reads it for the tab. Keep the clock
  // ahead until the reply shows, or the tab still counts as read less than 5 seconds ago.
  await waitFor(() => get('insp-feed').innerHTML.includes('A newer live reply.'), 5000);
  Date.now = realNow;
  assert.ok(get('insp-feed').innerHTML.indexOf('Full text read from the session by item_id.') < get('insp-feed').innerHTML.indexOf('A newer live reply.'), 'newest conversation item is last');
  assert.equal(anvilLog.scrollTop, 25, 'a live reply update preserves the reader position when they are scrolled up');
  assert.equal(inspectorInput.value, 'half written message', 'new session messages preserve the draft');
  assert.equal(inspectorInput.selectionStart, 5, '(1) new messages preserve the cursor when replacement-box focusin reports zero');
  assert.ok(focusinCursorPositions.length > focusinsBeforeMessageRefresh && focusinCursorPositions.slice(focusinsBeforeMessageRefresh).includes(0), '(1) the fake replacement textarea dispatches focusin at cursor zero');
  const afterTypingXX = `${inspectorInput.value.slice(0, inspectorInput.selectionStart)}XX${inspectorInput.value.slice(inspectorInput.selectionEnd)}`;
  assert.equal(afterTypingXX, 'half XXwritten message', '(1) typing continues at the preserved insertion point');
  assert.equal(fakes.document.activeElement, inspectorInput, 'new session messages preserve focus');
  on.focusin({ target: inspectorInput });
  const overviewButton = {
    dataset: { inspectorTab: 'overview' },
    closest(sel) { return sel === '[data-inspector-tab]' ? this : null; },
  };
  const sessionButton = {
    dataset: { inspectorTab: 'session' },
    closest(sel) { return sel === '[data-inspector-tab]' ? this : null; },
  };
  const showOverview = () => {
    sessionVisible = false;
    fakes.document.activeElement = overviewButton;
    on.click({ target: overviewButton });
  };
  const showSession = () => {
    sessionVisible = true;
    fakes.document.activeElement = sessionButton;
    on.click({ target: sessionButton });
  };
  on.pointerdown({ target: overviewButton });
  on.focusout({ target: inspectorInput, relatedTarget: overviewButton });
  showOverview();
  assert.doesNotMatch(get('insp-feed').innerHTML, /half written message/, 'overview does not expose the Session draft');
  showSession();
  assert.match(get('insp-feed').innerHTML, /half written message/, 'switching back restores the Session draft');
  assert.equal(inspectorInput.selectionStart, 5, 'tab changes restore the cursor');
  assert.equal(fakes.document.activeElement, inspectorInput, 'tab changes restore focus');
  globalOn.pointerdown();
  on.pointerdown({ target: overviewButton });
  on.focusout({ target: inspectorInput });
  sessionVisible = false;
  fakes.document.activeElement = overviewButton;
  on.click({ target: overviewButton });
  globalOn.pointerup();
  await new Promise(resolve => setTimeout(resolve, 180));
  globalOn.pointerdown();
  on.pointerdown({ target: sessionButton });
  sessionVisible = true;
  fakes.document.activeElement = sessionButton;
  on.click({ target: sessionButton });
  globalOn.pointerup();
  await new Promise(resolve => setTimeout(resolve, 180));
  assert.equal(inspectorInput.selectionStart, 5, '(2) delayed redraw after mouse-up restores cursor');
  assert.equal(fakes.document.activeElement, inspectorInput, '(2) delayed redraw after mouse-up restores focus');
  assert.match(get('insp-feed').innerHTML, /half written message/, '(2) delayed redraw restores text');
  on.pointerdown({ target: overviewButton });
  on.focusout({ target: inspectorInput });
  sessionVisible = false;
  fakes.document.activeElement = overviewButton;
  on.click({ target: overviewButton });
  sessionVisible = true;
  fakes.document.activeElement = sessionButton;
  on.click({ target: sessionButton });
  assert.equal(fakes.document.activeElement, inspectorInput, 'pointerdown fallback restores focus when focusout has no relatedTarget');
  const searchBox = { closest: () => null };
  on.pointerdown({ target: searchBox });
  on.focusout({ target: inspectorInput, relatedTarget: searchBox });
  fakes.document.activeElement = searchBox;
  const beforeUnfocusedRefresh = reads.length;
  intervalFns[0]();
  await waitFor(() => reads.length > beforeUnfocusedRefresh);
  assert.equal(fakes.document.activeElement, searchBox, 'refresh does not steal focus from another element');
  assert.match(get('insp-feed').innerHTML, /half written message/, 'blur to another element keeps the draft');
  selectedForInspector = 'wire';
  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: 'wire' } } : null } });
  await waitFor(() => get('insp-feed').innerHTML.includes('Claude lane session.'));
  assert.doesNotMatch(get('insp-feed').innerHTML, /half written message/, 'one agent never sees another agent’s draft');
  selectedForInspector = 'anvil';
  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: 'anvil' } } : null } });
  assert.match(get('insp-feed').innerHTML, /half written message/, 'returning to an agent restores only its own draft');
  inspectorInput.value = 'Inspector message';
  inspectorInput.selectionStart = inspectorInput.selectionEnd = inspectorInput.value.length;
  on.input({ target: inspectorInput });
  const msgForm = { dataset: { inspectorMessage: 'anvil' }, elements: { message: inspectorInput } };
  on.submit({ target: { closest: sel => sel === '[data-inspector-message]' ? msgForm : null }, preventDefault() {} });
  await waitFor(() => writes.some(([, path, body]) => path === '/agents/anvil/inbox' && body?.text === 'Inspector message'));
  await waitFor(() => /data-inspector-message-input="anvil"><\/textarea>/.test(get('insp-feed').innerHTML));
  assert.ok(writes.some(([, path, body]) => path === '/agents/anvil/inbox' && body?.from === 'human-supervisor' && body?.track === true));
  assert.doesNotMatch(get('insp-feed').innerHTML, /Inspector message/, '(a) a successful send clears the visible and stored draft');
  inspectorInput.value = '';
  selectedForInspector = 'wire';
  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: 'wire' } } : null } });
  await waitFor(() => get('insp-feed').innerHTML.includes('Claude lane session.'));
  assert.equal(sessionLog('claude-cli:wire').scrollTop, sessionLog('claude-cli:wire').scrollHeight, '(f) changing agent opens its log at the bottom');
  showOverview();
  showSession();
  assert.equal(sessionLog('claude-cli:wire').scrollTop, sessionLog('claude-cli:wire').scrollHeight, '(e) opening Session opens its log at the bottom');
  wireRows = [
    { id: 'wire-newest', type: 'assistant', text: 'Wire replied while at bottom.' },
    { id: 'wire-session-text', type: 'assistant', text: 'Claude lane session.' },
  ];
  const wireReadsBeforeReply = reads.filter(path => path === '/sessions/claude-cli%3Awire/messages').length;
  Date.now = () => realNow() + 6000;
  intervalFns[0]();
  await waitFor(() => reads.filter(path => path === '/sessions/claude-cli%3Awire/messages').length > wireReadsBeforeReply);
  Date.now = realNow;
  await waitFor(() => get('insp-feed').innerHTML.includes('Wire replied while at bottom.'));
  assert.equal(sessionLog('claude-cli:wire').scrollTop, sessionLog('claude-cli:wire').scrollHeight, '(g) new messages are followed while the reader is at bottom');
  assert.match(get('insp-feed').innerHTML, /Helm shows OpenCode sessions only/);
  assert.doesNotMatch(get('insp-feed').innerHTML, /href="http:\/\/127\.0\.0\.1:8840/);
  assert.match(get('insp-feed').innerHTML, /Open in Assistant/);
  const loadWireRows = async (session, rows, check) => {
    wireSession = session;
    wireRows = rows;
    const before = reads.length;
    intervalFns[0]();
    await waitFor(() => reads.length > before);
    await waitFor(check);
  };
  await loadWireRows('ses_tool_only', [{
    id: 'tool-only-turn', type: 'assistant',
    content: [{ type: 'tool', id: 'tool-only-call', name: 'shell', state: { status: 'completed', input: { command: 'npm test' } } }],
    time: { created: 1, completed: 2 },
  }], () => get('insp-feed').innerHTML.includes('tool-only-call'));
  assert.match(get('insp-feed').innerHTML, /<b>shell<\/b>[\s\S]*npm test/, '(b) a tool-only session displays its tool call');
  assert.doesNotMatch(get('insp-feed').innerHTML, /No messages in this session yet/, '(b) tool rows are not mistaken for an empty session');
  await loadWireRows('ses_reasoning_only', [{
    id: 'reasoning-only-turn', type: 'assistant',
    content: [{ type: 'reasoning', text: 'SECRET_SESSION_REASONING' }],
    time: { created: 3, completed: 4 },
  }], () => get('insp-feed').innerHTML.includes('This turn has no visible messages.'));
  assert.doesNotMatch(get('insp-feed').innerHTML, /No messages in this session yet|SECRET_SESSION_REASONING/, '(c) reasoning-only rows get a plain empty-visible-content message, not No messages or reasoning text');
  await loadWireRows('ses_empty_rows', [], () => get('insp-feed').innerHTML.includes('No messages in this session yet.'));
  assert.match(get('insp-feed').innerHTML, /No messages in this session yet/, '(d) an actually empty session says No messages');
  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: 'po-agent' } } : null } });
  await waitFor(() => get('insp-feed').innerHTML.includes('No session is available'));
  assert.match(get('insp-feed').innerHTML, /data-inspector-message="po-agent"/);
  wireSession = 'ses_wire_fail';
  failWireSession = true;
  const beforeWireRefresh = reads.length;
  intervalFns[0]();
  await waitFor(() => reads.length > beforeWireRefresh);
  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: 'wire' } } : null } });
  await waitFor(() => get('insp-feed').innerHTML.includes('This session is unavailable.'));
  assert.match(get('insp-feed').innerHTML, /<summary>Details<\/summary>/);
  assert.match(get('insp-feed').innerHTML, /unknown gemini session agy:62377877-raw-driver-detail/);
  failAgentMessage = true;
  selectedForInspector = 'anvil';
  on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: 'anvil' } } : null } });
  assert.doesNotMatch(get('insp-feed').innerHTML, /Inspector message/, '(a) a successful send leaves no stored draft when returning to the agent');
  const failedDraft = {
    value: 'keep this after failure', selectionStart: 8, selectionEnd: 8,
    dataset: { inspectorMessageInput: 'anvil' },
  };
  inputs.anvil = failedDraft;
  on.input({ target: failedDraft });
  const failedForm = { dataset: { inspectorMessage: 'anvil' }, elements: { message: failedDraft } };
  on.submit({ target: { closest: sel => sel === '[data-inspector-message]' ? failedForm : null }, preventDefault() {} });
  await waitFor(() => get('insp-feed').innerHTML.includes('simulated send failure'));
  assert.match(get('insp-feed').innerHTML, /keep this after failure/);

  tickets = tickets.map(t => t.id === 'tkt_seat_app' ? { ...t, state: 'done' }
    : t.id === 'tkt_seat_docs' ? { ...t, hops: [...t.hops, { stage: 'test', agent: 'pt', session_id: 'ses_docs_pt', state: 'running', started: new Date().toISOString() }] }
      : t.id === 'tkt_seat_next' ? { ...t, state: 'done' } : t);
  intervalFns[0]();
  await waitFor(() => !boardCard(appSeat).length && boardCard(docsSeat).includes('pt'));
  assert.ok(boardCard('fe-agent').includes('tkt_named_fe'));
});
