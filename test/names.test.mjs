// Tests for #17: "Jay" instead of "You", "Needs Jay", agent job beside name, no-role agents, escaping, and human-supervisor requests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

test('shows Jay, Needs Jay, each agent job, handles an agent with no role, escapes agent text, and keeps human-supervisor in requests', async t => {
  const writes = [];
  const reads = [];
  const now = Date.now();
  const fleet = http.createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    const urlPath = req.url.split('?')[0];
    if (req.method !== 'GET') {
      writes.push([req.method, urlPath, text ? JSON.parse(text) : null]);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    reads.push(urlPath);
    const routes = {
      '/health': { ok: true, home: 'Issue 17 test' },
      '/agents': {
        data: [
          { agent: 'claude', roles: [{ role: 'sr', enabled: true }], model: 'anthropic/claude-opus-5-5', lane: 'claude-cli', lane_up: true },
          { agent: 'pt-luna', roles: [], model: 'openai/gpt-6-luna', lane: 'opencode', lane_up: true },
          { agent: 'very-long-agent-name-for-narrow-phone-screens', roles: [{ role: 'refactor', enabled: true }], model: 'openai/gpt-5', lane: 'opencode', lane_up: true },
          { agent: 'evil<img src=x>', roles: [{ role: '<script>alert(1)</script>', enabled: true }], model: 'openai/gpt-5', lane: 'opencode', lane_up: true },
        ],
      },
      '/agents/context': {
        data: [
          { agent: 'claude', session_id: 'ses_claude', tokens: 12_000, limit: 150_000, idle: false, last_at: new Date(now - 60_000).toISOString() },
          { agent: 'pt-luna', session_id: 'ses_luna', tokens: 4_000, limit: 150_000, idle: true, last_at: new Date(now - 120_000).toISOString() },
          { agent: 'very-long-agent-name-for-narrow-phone-screens', session_id: 'ses_long', tokens: 2_000, limit: 150_000, idle: true, last_at: new Date(now - 180_000).toISOString() },
          { agent: 'evil<img src=x>', session_id: 'ses_evil', tokens: 160_000, limit: 150_000, idle: true, last_at: new Date(now - 240_000).toISOString() },
        ],
      },
      '/agents/usage': { data: [] },
      '/drivers': { data: [] },
      '/permissions': { data: [] },
      '/tickets': {
        data: [
          {
            id: 'tkt_17',
            request: 'Check Jay and role labels',
            from: 'human-supervisor',
            state: 'open',
            stage: 'build',
            hops: [
              { stage: 'build', agent: 'claude', state: 'running', started: new Date(now - 60_000).toISOString() },
              { stage: 'support', agent: 'pt-luna', state: 'done', started: new Date(now - 30_000).toISOString() },
            ],
          },
        ],
      },
      '/handshakes': {
        data: [
          {
            msg_id: 'send_from_claude',
            sender: 'claude',
            recipient: 'human-supervisor',
            state: 'sent',
            topic: 'Need Jay review',
            created_at: now - 30_000,
          },
        ],
      },
      '/agents/human-supervisor/inbox': {
        session_id: 'ses_human-supervisor_inbox_home',
        data: [
          {
            id: 'msg_from_claude',
            sessionID: 'ses_human-supervisor_inbox_home',
            time: { created: now - 60_000 },
            payload: { text: 'From: claude\nReady for review.' },
          },
          {
            id: 'msg_from_norole',
            sessionID: 'ses_human-supervisor_inbox_home',
            time: { created: now - 45_000 },
            payload: { text: 'From: pt-luna\nNo role agent checking in.' },
          },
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
      dataset: {}, style: {}, attrs: {}, innerHTML: '', textContent: '', scrollTop: 0, returnValue: '',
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

  // Verify static HTML also uses Needs Jay (not Needs you).
  const indexHtml = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(indexHtml.includes('aria-label="Needs Jay"'));
  assert.ok(!indexHtml.includes('Needs you'));

  // Needs Jay heading, aria-label, agent jobs, no-role agent, and escaping.
  const triage = get('triage').innerHTML;
  assert.equal(get('triage').attrs['aria-label'], 'Needs Jay');
  assert.ok(triage.includes('Needs Jay <span class="count-pill">4</span>'));
  assert.ok(!triage.includes('Needs you'));
  const claudeChip = triage.split('<button ').find(c => c.includes('data-need="msg_from_claude"'));
  assert.ok(claudeChip.includes('claude') && claudeChip.includes('senior engineer'));
  const noRoleChip = triage.split('<button ').find(c => c.includes('data-need="msg_from_norole"'));
  assert.ok(noRoleChip.includes('pt-luna') && !noRoleChip.includes('triage-job') && !noRoleChip.includes('null'));
  assert.ok(!triage.includes('<img src=x') && !triage.includes('<script>alert(1)</script>'));
  assert.ok(triage.includes('evil&#60;img src=x&#62;'));

  // Board: claude shows senior engineer and <- Jay; pt-luna shows only name + model; long name and XSS escaped.
  const board = get('board').innerHTML;
  const card = id => board.split('<article ').find(c => c.includes(`data-agent="${id}"`)) || '';
  assert.ok(card('claude').includes('claude') && card('claude').includes('senior engineer'));
  assert.ok(card('claude').includes('← Jay') && card('claude').includes('→ pt-luna'));
  assert.ok(card('pt-luna').includes('pt-luna') && !card('pt-luna').split('<div class="card-links">')[0].includes('agent-job') && !card('pt-luna').includes('null'));
  assert.ok(card('pt-luna').includes('claude') && card('pt-luna').includes('senior engineer'));
  assert.ok(card('pt-luna').includes('gpt-6-luna') && !card('pt-luna').includes('pt-luna · gpt-6-luna'));
  assert.ok(card('very-long-agent-name-for-narrow-phone-screens').includes('refactor engineer'));
  assert.ok(!board.includes('<img src=x>') && !board.includes('<script>alert(1)</script>'));
  assert.ok(board.includes('&#60;script&#62;alert(1)&#60;/script&#62;'));
  assert.ok(!board.includes('>You<') && !board.includes('← You'));

  // Inspector on no-role agent vs roled agent.
  on.click({ target: { closest: sel => (sel === '[data-agent]' ? { dataset: { agent: 'pt-luna' } } : null) } });
  const inspNoRole = get('insp-head').innerHTML;
  assert.ok(inspNoRole.includes('pt-luna') && !inspNoRole.includes('agent-job') && !inspNoRole.includes('null'));

  on.click({ target: { closest: sel => (sel === '[data-agent]' ? { dataset: { agent: 'claude' } } : null) } });
  const inspClaude = get('insp-head').innerHTML;
  assert.ok(inspClaude.includes('claude') && inspClaude.includes('senior engineer'));
  assert.ok(get('insp-feed').innerHTML.includes('← Jay'));

  // Topology: Jay node, agent job lines, no-role node has no job line, no "You" label, hostile text escaped.
  on.keydown({ key: '2', target: {}, preventDefault() {} });
  on.click({ target: { closest: selector => selector === '[data-topo-lens]' ? { dataset: { topoLens: 'map' } } : null } });
  const topo = get('topo').innerHTML;
  assert.ok(topo.includes('>Jay</text>') && topo.includes('aria-label="Jay, Requests and answers"'));
  assert.ok(topo.includes('aria-label="claude, senior engineer'));
  assert.ok(topo.includes('aria-label="very-long-agent-name-for-narrow-phone-screens, refactor engineer'));
  const lunaNode = topo.split('<g class="t-node').find(n => n.includes('data-agent="pt-luna"'));
  assert.ok(lunaNode && !lunaNode.includes('t-job') && !lunaNode.includes('null'));
  assert.ok(!topo.includes('>You<') && !topo.includes('aria-label="You"'));
  assert.ok(!topo.includes('<img src=x>') && !topo.includes('<script>alert(1)</script>'));

  // Activity: Jay route, Jay did chip, Jay pill, agent jobs beside names, no-role agent without job.
  on.keydown({ key: '3', target: {}, preventDefault() {} });
  const act = get('activity').innerHTML;
  assert.ok(get('act-chips').innerHTML.includes('Jay did') && !get('act-chips').innerHTML.includes('You did'));
  assert.ok(act.includes('>Jay<') && act.includes('>senior engineer<') && !act.includes('>You<'));
  assert.ok(!act.includes('<img src=x>') && !act.includes('<script>alert(1)</script>'));

  // Requests sent through controller STILL use human-supervisor, never Jay.
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_from_claude' } } : null) } });
  const dlg = dialogs.at(-1);
  assert.ok(dlg.innerHTML.includes('Message from claude (senior engineer)'));
  dlg.submit('answer', { text: 'Ship it' });
  await waitFor(() => writes.length >= 1 && get('said').textContent.includes('Answer claude: done'));
  assert.deepEqual(writes[0], ['POST', '/agents/claude/inbox', { text: 'Ship it', from: 'human-supervisor', track: true }]);
  assert.ok(reads.includes('/agents/human-supervisor/inbox'));

  // Activity also records Jay's action with Jay pill and Jay route.
  on.keydown({ key: '3', target: {}, preventDefault() {} });
  const actAfter = get('activity').innerHTML;
  assert.ok(actAfter.includes('<span class="pill ok">Jay</span>'));
  assert.ok(!actAfter.includes('>you<') && !actAfter.includes('>You<'));
});
