// Regression tests for Needs you triage rendering: unterminated rules headers (#14) and out-of-range dates (#15).
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('drawTriage survives out-of-range dates, preserves unterminated-rules inbox items without rules text, and escapes agent text', async t => {
  const on = {}, elements = new Map(), dialogs = [];
  const element = () => {
    const el = {
      dataset: {}, style: {}, innerHTML: '', textContent: '', scrollTop: 0, returnValue: '',
      classList: { add() {}, remove() {}, toggle() {} },
      contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, scrollIntoView() {},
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
  const intervals = [];
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  t.after(() => { for (const id of intervals) realClearInterval(id); });

  const routes = {
    '/api/health': { ok: true, home: 'Triage test' },
    '/api/agents': {
      data: [
        { agent: 'anvil', roles: [{ role: 'be', enabled: true }], model: 'openai/gpt-5', lane: 'opencode', lane_up: true },
        { agent: 'wire', roles: [{ role: 'fe', enabled: true }], model: 'anthropic/claude-sonnet-5', lane: 'claude-cli', lane_up: true },
        { agent: 'opencode-pm', roles: [{ role: 'pm', enabled: true }], model: 'openai/gpt-5', lane: 'opencode', lane_up: true },
      ],
    },
    '/api/context': {
      data: [{ agent: 'anvil', session_id: 'ses_anvil_1', tokens: 1000, limit: 150_000, idle: false, last_at: new Date().toISOString() }],
    },
    '/api/usage': { data: [] },
    '/api/drivers': { data: [] },
    '/api/permissions': { data: [] },
    '/api/tickets': { data: [] },
    '/api/handshakes': {
      data: [
        {
          msg_id: 'send_bad_date',
          sender: 'opencode-pm',
          recipient: 'human-supervisor',
          state: 'sent',
          topic: 'Ship <svg onload=alert(1)>?',
          created_at: -1e16,
        },
      ],
    },
    '/api/inbox': {
      session_id: 'ses_human-supervisor_inbox_home',
      data: [
        {
          id: 'msg_valid_date',
          time: { created: Date.now() - 120_000 },
          payload: { text: 'From: anvil\nNormal dated message' },
        },
        {
          id: 'msg_bad_date',
          time: { created: 1e16 },
          payload: { text: 'From: wire\nOut of range date <script>alert(1)</script>' },
        },
        {
          id: 'msg_unclosed_from',
          time: { created: Date.now() - 60_000 },
          payload: {
            text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- secret rule line\nFrom: anvil | Topic: Unclosed\nKeep <b>this</b> message',
          },
        },
        {
          id: 'msg_unclosed_ambiguous',
          time: { created: Date.now() - 30_000 },
          payload: {
            text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- secret rule line\nAmbiguous body <img src=x>',
          },
        },
      ],
    },
  };

  const fakes = {
    document: {
      title: '', activeElement: null, hidden: true, getElementById: get, querySelector: () => null, querySelectorAll: () => [],
      addEventListener: (type, f) => { on[type] = f; }, createElement: element, body: { append: d => dialogs.push(d) },
    },
    CSS: { escape: s => String(s).replace(/[^\w-]/g, '\\$&') },
    location: { search: '', hash: '' }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: q => ({ matches: q.includes('reduced-motion') }), addEventListener() {},
    setInterval: (fn, ms) => { const id = realSetInterval(fn, ms); intervals.push(id); return id; },
    fetch: async url => ({
      ok: true,
      status: 200,
      json: async () => routes[String(url).split('?')[0]] || { data: [] },
    }),
  };
  for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  await import('../public/controller.js');

  const triage = get('triage').innerHTML;
  const chip = id => triage.split('<button ').find(c => c.includes(`data-need="${id}"`)) || '';

  assert.equal(fakes.document.title, '(5) Fleet Controller');
  assert.ok(triage.includes('Needs Jay <span class="count-pill">5</span>'));
  assert.ok(chip('msg_valid_date').includes('backend engineer'));
  assert.ok(chip('send_bad_date').includes('product manager'));

  // Valid timestamp renders <time>; out-of-range timestamps render the item without <time> and escape hostile text.
  assert.ok(chip('msg_valid_date').includes('<time class="triage-time" datetime="'));
  assert.ok(chip('msg_bad_date').includes('Out of range date &#60;script&#62;alert(1)&#60;/script&#62;'));
  assert.ok(!chip('msg_bad_date').includes('<script>'));
  assert.ok(!chip('msg_bad_date').includes('<time'));

  assert.ok(chip('send_bad_date').includes('Ship &#60;svg onload=alert(1)&#62;?'));
  assert.ok(!chip('send_bad_date').includes('<svg'));
  assert.ok(!chip('send_bad_date').includes('<time'));

  // Unterminated rules with From: keeps message, omits rules text, escapes HTML in both chip and opened modal.
  assert.ok(chip('msg_unclosed_from').includes('Keep &#60;b&#62;this&#60;/b&#62; message'));
  assert.ok(!triage.includes('secret rule line') && !triage.includes('Fleet rules'));
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_unclosed_from' } } : null) } });
  const dlgFrom = dialogs.at(-1);
  assert.ok(dlgFrom.innerHTML.includes('Keep &#60;b&#62;this&#60;/b&#62; message'));
  assert.ok(!dlgFrom.innerHTML.includes('<b>this</b>'));
  assert.ok(!dlgFrom.innerHTML.includes('secret rule line') && !dlgFrom.innerHTML.includes('Fleet rules'));
  dlgFrom.submit('');
  await new Promise(r => setTimeout(r, 0));

  // Unterminated rules without delimiter or From: is not dropped and hides rules text in both chip and modal.
  assert.ok(chip('msg_unclosed_ambiguous').length > 0);
  assert.ok(!chip('msg_unclosed_ambiguous').includes('Ambiguous body'));
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_unclosed_ambiguous' } } : null) } });
  const dlgAmb = dialogs.at(-1);
  assert.ok(!dlgAmb.innerHTML.includes('secret rule line') && !dlgAmb.innerHTML.includes('Fleet rules'));
  assert.ok(!dlgAmb.innerHTML.includes('<img src=x'));
  dlgAmb.submit('');
  await new Promise(r => setTimeout(r, 0));

  // Activity view also survives out-of-range handshake dates and escapes hostile text.
  on.keydown({ key: '3', target: {}, preventDefault() {} });
  const activity = get('activity').innerHTML;
  assert.ok(activity.includes('Ship &#60;svg onload=alert(1)&#62;?'));
  assert.ok(!activity.includes('<svg') && !activity.includes('Invalid Date'));
});
