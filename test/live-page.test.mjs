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
  const fleet = http.createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    const path = req.url.split('?')[0];
    if (req.method !== 'GET') {
      writes.push([req.method, path, text ? JSON.parse(text) : null]);
      const del = /^\/sessions\/ses_dynamic_99\/inbox\/([^/]+)$/.exec(path);
      if (req.method === 'DELETE' && del) inbox = inbox.filter(x => x.id !== decodeURIComponent(del[1]));
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    reads.push(path);
    const routes = {
      '/health': { ok: true, home: 'Live test' },
      '/agents': {
        data: [
          { agent: 'anvil', roles: [{ role: 'be', enabled: true }], model: 'openai/gpt-5', lane: 'opencode', lane_up: true },
          { agent: 'wire', roles: [{ role: 'fe', enabled: true }], model: 'anthropic/claude-sonnet-5', lane: 'claude-cli', lane_up: true },
          { agent: 'po-agent', roles: [{ role: 'po', enabled: true }], model: 'anthropic/claude-sonnet-5', lane: 'claude-cli', lane_up: true },
        ],
      },
      '/agents/context': {
        data: [
          { agent: 'anvil', session_id: 'ses_anvil_1', tokens: 12_000, limit: 150_000, idle: false, last_at: new Date().toISOString() },
        ],
      },
      '/agents/usage': { data: [] },
      '/drivers': { data: [] },
      '/permissions': { data: [] },
      '/tickets': { data: [] },
      '/handshakes': {
        data: [{
          msg_id: 'send_live_dup',
          item_id: 'msg_live_dup',
          sender: 'po-agent',
          recipient: 'human-supervisor',
          state: 'sent',
          topic: 'Ship exact SHA?',
          created_at: Date.now() - 30_000,
        }],
      },
      '/agents/human-supervisor/inbox': { session_id: 'ses_dynamic_99', data: inbox },
    };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(routes[path] || { data: [] }));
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
      title: '', activeElement: null, hidden: true, getElementById: get, querySelector: sel => (sel === '.inspector' ? element() : null), querySelectorAll: () => [],
      addEventListener: (type, f) => { on[type] = f; }, createElement: element, body: { append: d => dialogs.push(d) },
    },
    CSS: { escape: s => String(s).replace(/[^\w-]/g, '\\$&') },
  location: { search: '', hash: '#activity', href: 'http://localhost/#activity', assigned: '', assign(url) { this.assigned = url; } }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem() {} },
    matchMedia: q => ({ matches: q.includes('reduced-motion') }), addEventListener() {},
    setInterval: (fn, ms) => { const id = realSetInterval(fn, ms); intervals.push(id); return id; },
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
  assert.equal(intervals.length, 1);
  assert.equal(fakes.document.title, '(3) Fleet Controller');
  assert.equal(get('connection').textContent, 'Connected');
  assert.ok(get('triage').innerHTML.includes('Needs Jay <span class="count-pill">3</span>'));
  assert.ok(get('triage').innerHTML.includes('Ready to merge?'));
  assert.ok(!get('triage').innerHTML.includes('Fleet rules (FLEET.md'));
  assert.ok(!get('triage').innerHTML.includes('fleet-admission'));
  assert.equal(get('triage').innerHTML.split('Ship exact SHA?').length - 1, 2);

  // Board, Topology, and Activity all draw cleanly on normal-mode data.
  on.keydown({ key: '1', target: {}, preventDefault() {} });
  assert.ok(get('board').innerHTML.includes('data-agent="anvil"'));
  on.keydown({ key: '2', target: {}, preventDefault() {} });
  assert.ok(get('topo').innerHTML.includes('<svg viewBox='));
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
  await waitFor(() => writes.length >= 2 && fakes.document.title === '(2) Fleet Controller');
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
  await waitFor(() => writes.length >= 3 && fakes.document.title === '(1) Fleet Controller');
  assert.deepEqual(writes[2], ['DELETE', '/sessions/ses_dynamic_99/inbox/msg_live_alert', null]);
  assert.ok(!get('triage').innerHTML.includes('msg_live_alert'));

  // Tracked duplicate item Done sends DELETE + handshake ack and reaches zero waiting.
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_live_dup' } } : null) } });
  dialogs.at(-1).submit('done');
  await waitFor(() => writes.length >= 5 && fakes.document.title === 'Fleet Controller');
  assert.ok(writes.some(([m, p]) => m === 'DELETE' && p === '/sessions/ses_dynamic_99/inbox/msg_live_dup'));
  assert.ok(writes.some(([m, p, b]) => m === 'POST' && p === '/handshakes/send_live_dup/ack' && b?.agent === 'human-supervisor'));
  assert.ok(get('triage').innerHTML.includes('Nothing is waiting for you.'));
});
