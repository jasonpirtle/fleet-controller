// The real page code on made-up data, with just enough of a fake browser to read what it draws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ask } from '../public/controller-dialog.js';

const on = {}, elements = new Map(), dialogs = [];
const storage = new Map([['fleet-controller-topo-layout', 'map']]);
const element = () => {
  const el = {
    dataset: {}, style: {}, innerHTML: '', textContent: '', scrollTop: 0, returnValue: '',
    classList: { add() {}, remove() {}, toggle() {} },
    contains: () => false, querySelector: () => null, querySelectorAll: () => [], _attrs: {}, setAttribute(name, value) { this._attrs[name] = value; }, getAttribute(name) { return this._attrs[name] ?? null; },
    addEventListener(type, fn) { (el._listeners[type] ||= []).push(fn); },
    showModal() {}, remove() {}, focus() {},
    getBoundingClientRect: () => ({ width: 1000, height: 600 }),
    _listeners: {},
    submit(action, values = {}) {
      el.returnValue = action;
      const elements = new Proxy(values, { get: (t, k) => ({ value: t[k] ?? '', files: [] }) });
      el.querySelector = sel => (sel === 'form' ? { elements } : null);
      for (const fn of el._listeners.close || []) fn();
    },
  };
  return el;
};
const get = id => elements.get(id) || elements.set(id, element()).get(id);
const fakes = {
  document: {
    title: '', activeElement: null, hidden: false, getElementById: get, querySelector: () => null, querySelectorAll: () => [],
    addEventListener: (type, f) => { on[type] = f; }, createElement: element, body: { append: d => dialogs.push(d) },
  },
  location: { search: '?sample', hash: '', href: 'http://localhost/?sample', assigned: '', assign(url) { this.assigned = url; } }, history: { replaceState() {} }, localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  matchMedia: q => ({ matches: q.includes('reduced-motion') }), addEventListener() {},
  MouseEvent: class MouseEvent {},
  fetch: () => { throw new Error('sample mode must not call fetch'); },
};
for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
await import('../public/controller.js');
on.keydown({ key: '2', target: {}, preventDefault() {} });
assert.match(get('topo-lens').innerHTML, /id="topo-lens-circles"[^>]*aria-pressed="true"/, 'legacy Map preference opens on Circles');
on.keydown({ key: '1', target: {}, preventDefault() {} });

const press = key => on.keydown({ key, target: {}, preventDefault() {} });
const choose = agent => on.click({ target: { closest: sel => (sel === '[data-agent]' ? { dataset: { agent } } : null) } });
const chooseLens = value => on.click({ target: { closest: sel => sel === '[data-topo-lens]' ? { dataset: { topoLens: value } } : null } });
const card = id => get('board').innerHTML.split('<article ').find(x => x.includes(`data-agent="${id}"`));
const node = id => topologyNode(id);
const topologyNode = id => {
  const html = get('topo').innerHTML, at = html.indexOf(`data-agent="${id}"`);
  const start = html.lastIndexOf('<g class="t-node', at), end = html.indexOf('</g>', at);
  return start < 0 || end < 0 ? '' : html.slice(start, end + 4);
};
const label = html => html.match(/aria-label="([^"]*)"/)[1];
const has = (html, ...words) => words.map(w => html.includes(w));

test('a card and a node show working, blocked, or both, in words and in signs', () => {
  assert.match(get('test-banner').textContent, /TEST MODE/);
  assert.equal(get('test-banner').hidden, false);
  assert.equal(get('test-mode').getAttribute('aria-checked'), 'true');
  const want = { anvil: [true, false], agy: [true, false], wire: [false, true], forge: [true, true], 'opencode-pm': [false, false] };
  for (const [view, find, outline] of [['1', card, 'is-working'], ['2', node, ' working']]) {
    press(view);
    if (view === '2') on.click({ target: { closest: selector => selector === '[data-topo-lens]' ? { dataset: { topoLens: 'map' } } : null } });
    for (const [id, [working, blocked]] of Object.entries(want)) {
      const html = find(id);
      assert.deepEqual(has(html, outline, '>Working', 'blocked', view === '2' ? 't-alert-mark' : 'stop-sign', 'Blocked'), [working, working, blocked, view === '2' ? (blocked || id === 'agy') : blocked, blocked], `${id} in view ${view}`);
      assert.deepEqual(has(label(html), 'Working', 'Blocked'), [working, blocked], `${id} label in view ${view}`);
      // A dimmed outline would be as faint as the old one.
      if (working || blocked) assert.doesNotMatch(html.slice(0, 80), / dim/);
    }
  }
  press('1');
  assert.match(get('tally').textContent, /^7 working/);
  for (const [workspace, ticket] of [['sample-api', 'tkt_sample1'], ['sample-web', 'tkt_sample5']]) {
    const id = `seat:${workspace}:${ticket}`;
    assert.ok(card(id).includes(`Project:</span> ${workspace}`));
    assert.ok(card(id).includes(`Stage:</span> ${workspace === 'sample-api' ? 'build' : 'test'}`));
  }
  press('2');
  on.click({ target: { closest: selector => selector === '[data-topo-lens]' ? { dataset: { topoLens: 'map' } } : null } });
  for (const [workspace, ticket] of [['sample-api', 'tkt_sample1'], ['sample-web', 'tkt_sample5']]) {
    const id = `seat:${workspace}:${ticket}`, html = topologyNode(id);
    assert.ok(html.includes('class="t-circle-name"'));
    assert.ok(html.includes(`aria-label="fe, frontend engineer, ${workspace}, ${ticket},`));
    assert.ok(html.includes(ticket) && !html.includes(`>${ticket}</text>`));
  }
  assert.notEqual(topologyNode('seat:sample-api:tkt_sample1'), topologyNode('seat:sample-web:tkt_sample5'));
  press('1');
});

test('sample seat cards are keyboard selectable, searchable, and expose only their own session actions', () => {
  const id = 'seat:sample-api:tkt_sample1';
  const target = {
    matches: () => true,
    dispatchEvent() {
      on.click({ target: { closest: sel => sel === '[data-agent]' ? { dataset: { agent: id } } : null } });
    },
  };
  on.keydown({ key: 'Enter', target, preventDefault() {} });
  assert.match(get('insp-head').innerHTML, /Ticket: tkt_sample1/);
  assert.match(get('insp-head').innerHTML, /sample-api/);
  assert.match(get('insp-head').innerHTML, /build/);
  assert.match(get('dock').innerHTML, /data-do="stop"/);
  assert.doesNotMatch(get('dock').innerHTML, /data-do="(?:message|clear|start|model|bench|help|context)"/);
  assert.match(get('insp-feed').innerHTML, /data-do="read"/);

  on.keydown({ key: 'k', ctrlKey: true, target: {}, preventDefault() {} });
  assert.ok(get('palette-list').innerHTML.includes('fe — sample-api · tkt_sample1'));
});

test('sample agent filters and project picker work in Board and Topology without API reads', () => {
  const boardFilters = get('show-chips').innerHTML, topoFilters = get('topo-agent-filters').innerHTML;
  const order = ['working', 'active', 'project', 'ateam', 'all'];
  assert.deepEqual(order.map(id => boardFilters.indexOf(`id="board-filter-${id}"`)).sort((a, b) => a - b), order.map(id => boardFilters.indexOf(`id="board-filter-${id}"`)));
  for (const id of order) {
    assert.ok(boardFilters.includes(`id="board-filter-${id}"`) && boardFilters.includes('filter-count'));
    assert.ok(topoFilters.includes(`id="topology-filter-${id}"`));
  }
  assert.match(boardFilters, /class="chip active" id="board-filter-active"/);
  assert.ok(boardFilters.includes('sample-tools') && topoFilters.includes('sample-tools'));
  const tally = get('tally').textContent, triage = get('triage').innerHTML;
  const chooseFilter = value => on.click({ target: { closest: sel => sel === '[data-filter]' ? { dataset: { filter: 'show', value } } : null } });
  const topo = get('topo'), oldRect = topo.getBoundingClientRect;
  topo.clientWidth = 1100;
  topo.clientHeight = 570;
  topo.getBoundingClientRect = () => ({ width: 1200, height: 700 });
  press('2');
  assert.match(get('topo').innerHTML, /<svg viewBox="0 0 \d+ \d+" id="topoSvg" width="\d+" height="\d+"/);
  assert.match(get('topo').innerHTML, /t-edge ticket/);
  assert.match(get('topo').innerHTML, /t-edge ticket return dash/);
  assert.match(get('topo-chips').innerHTML, /Simulate a hand-off/);
  on.click({ target: { closest: sel => sel === '#simulate' ? {} : null } });
  topo.getBoundingClientRect = oldRect;
  topo.clientWidth = 1000;
  topo.clientHeight = 600;
  assert.match(get('topo').innerHTML, /class="t-avatar-circle"[^>]*r="[3-6]\d"/);
  get('topo').scrollTop = 123;
  choose('anvil');
  assert.equal(get('topo').scrollTop, 123);
  chooseFilter('working');
  assert.equal(get('topo').scrollTop, 0);
  assert.match(get('topo').innerHTML, /class="t-avatar-circle"[^>]*r="[3-6]\d"/);
  assert.match(get('topo-agent-filters').innerHTML, /class="chip active" id="topology-filter-working"/);
  press('1');
  assert.match(get('show-chips').innerHTML, /class="chip active" id="board-filter-working"/);
  assert.equal(get('tally').textContent, tally);
  assert.equal(get('triage').innerHTML, triage);
  assert.ok(get('board').innerHTML.includes('seat:sample-api:tkt_sample1'));
  chooseFilter('ateam');
  assert.ok(get('board').innerHTML.includes('data-agent="anvil"'));
  assert.ok(!get('board').innerHTML.includes('seat:sample-api:tkt_sample1'));
  chooseFilter('all');
  assert.ok(get('board').innerHTML.includes('seat:sample-api:tkt_sample1'));

  on.change({ target: { closest: sel => sel === '[data-project-filter]' ? { value: 'sample-tools' } : null } });
  assert.match(get('show-chips').innerHTML, /class="chip active" id="board-filter-project"/);
  assert.match(get('board').innerHTML, /No agents are on open tickets in sample-tools/);
  press('2');
  assert.match(get('topo-agent-filters').innerHTML, /class="chip active" id="topology-filter-project"/);
  assert.match(get('topo').innerHTML, /Idle · 0/);
  assert.equal(get('tally').textContent, tally);
  assert.equal(get('triage').innerHTML, triage);
  assert.equal(storage.get('fleet-controller-agent-filter'), 'project');
  assert.equal(storage.get('fleet-controller-agent-project'), 'sample-tools');
  chooseFilter('active');
  chooseFilter('project');
  choose('anvil');
  press('2');
  assert.match(get('topo-lens').innerHTML, /id="topo-lens-map"[^>]*aria-pressed="true"/, 'the new preference remembers a deliberate Map choice');
  for (const lens of ['map', 'constellation', 'circles', 'pipelines']) {
    chooseLens(lens);
    assert.match(get('topo-lens').innerHTML, new RegExp(`id="topo-lens-${lens}"[^>]*aria-pressed="true"`));
    assert.equal(storage.get('fleet-controller-topo-layout-v2'), lens);
    assert.match(get('insp-head').innerHTML, /anvil/, 'changing topology view keeps the selected agent');
    assert.match(get('topo-agent-filters').innerHTML, /id="topology-filter-project"/);
  }
  assert.match(get('topo').innerHTML, /class="pipe-view"/);
  chooseFilter('active');
  chooseLens('constellation');
  assert.match(get('topo-tickets').innerHTML, /data-topo-ticket="tkt_sample_flow"/);
  on.click({ target: { closest: sel => sel === '[data-topo-ticket]' ? { dataset: { topoTicket: 'tkt_sample_flow' } } : null } });
  assert.match(get('topo-tickets').innerHTML, /data-topo-ticket="tkt_sample_flow" aria-pressed="true"/);
  assert.match(get('topo-hud').innerHTML, /data-topo-zoom="fit"/);
  on.click({ target: { closest: sel => sel === '[data-topo-zoom]' ? { dataset: { topoZoom: '1' } } : null } });
  assert.match(get('topo-hud').innerHTML, /data-topo-zoom="1" aria-pressed="true"/);
  assert.match(get('topo').innerHTML, /class="t-handoff" role="button" tabindex="0" data-handoff=/);
  press('1');
  assert.match(get('board').innerHTML, /opencode-pm/);
});

test('Test mode is switchable from the header and Ctrl K palette', () => {
  on.click({ target: { closest: sel => sel === '#test-mode' ? {} : null } });
  assert.equal(fakes.location.assigned, '/');
  fakes.location.assigned = '';
  on.click({ target: { closest: sel => sel === '#open-palette' ? {} : null } });
  assert.ok(get('palette-list').innerHTML.includes('Turn off Test mode'));
});

test('Pipeline Resolve reuses the existing action flow and sends no write in Test mode', async () => {
  press('2');
  chooseLens('pipelines');
  assert.match(get('topo').innerHTML, /data-need="tkt_sample2"/);
  on.click({ target: { closest: sel => sel === '[data-need]' ? { dataset: { need: 'tkt_sample2' } } : null } });
  const resolve = dialogs.at(-1);
  assert.match(resolve.innerHTML, /Unblock this ticket/);
  resolve.submit('go', { note: 'continue safely', agent: '' });
  await new Promise(r => setTimeout(r, 0));
  assert.match(get('said').textContent, /Sample only: nothing was sent/);
  press('1');
});

test('an agent that is both keeps every sign when selected, and its controls treat it as working', () => {
  choose('forge');
  assert.deepEqual(has(get('insp-head').innerHTML, '>Working<', 'Blocked<', 'stop-sign'), [true, true, true]);
  assert.match(card('forge'), /class="card selected is-working is-blocked"/);
  press('2');
  chooseLens('map');
  assert.deepEqual(has(node('forge'), ' selected working blocked', 't-selection-ring', 't-focus', 't-alert-mark'), [true, true, true, true]);
  assert.equal(node('anvil').includes('t-selection-ring'), false);
  press('x');
  assert.match(dialogs.at(-1).innerHTML, /Stop forge\?/);
  press('m');
  assert.deepEqual(has(dialogs.at(-1).innerHTML, 'Message forge', 'Send after this turn', 'Send into this turn'), [true, true, true]);
});

test('sending into the turn is offered only on the opencode lane', () => {
  choose('agy');
  press('m');
  assert.deepEqual(has(dialogs.at(-1).innerHTML, 'Message agy', 'Send after this turn', 'Send into this turn'), [true, true, false]);
});

test('Needs Jay lists inbox items with sender, job, time, first real line, no double count, and handles Answer, Alert, and Done in sample mode', async () => {
  const triage = get('triage').innerHTML;
  assert.equal(fakes.document.title, '(10) Fleet Controller');
  assert.ok(triage.includes('Needs Jay <span class="count-pill">10</span>'));
  assert.ok(triage.includes('anvil') && triage.includes('backend engineer') && triage.includes('min ago') && triage.includes('Ready to push the branch'));
  assert.ok(triage.includes('opencode') && triage.includes('product tester') && triage.includes('All unit tests pass on the branch'));
  assert.ok(!triage.includes('Fleet rules (FLEET.md'));
  assert.ok(!triage.includes('fleet-admission'));
  // Tracked message m4 appears once (as po-agent inbox item), not twice as Question.
  assert.equal(triage.split('Merge now, or wait for the release note?').length - 1, 2); // title + visible text on one chip

  // Open fleet-api alert: no Answer, has Select wire and Done; clicking Select wire picks wire.
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_sample_2' } } : null) } });
  const alertDlg = dialogs.at(-1);
  assert.ok(alertDlg.innerHTML.includes('Alert from fleet-api'));
  assert.ok(!alertDlg.innerHTML.includes('value="answer"'));
  assert.ok(alertDlg.innerHTML.includes('value="select"') && alertDlg.innerHTML.includes('Select wire'));
  assert.ok(alertDlg.innerHTML.includes('value="done"'));
  alertDlg.submit('select');
  await new Promise(r => setTimeout(r, 0));
  assert.match(get('insp-head').innerHTML, /wire/);

  // Open normal message and submit Answer (in sample mode nothing is sent), then mark Done.
  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_sample_1' } } : null) } });
  const answerDlg = dialogs.at(-1);
  assert.ok(answerDlg.innerHTML.includes('value="answer"') && answerDlg.innerHTML.includes('value="done"'));
  answerDlg.submit('answer', { text: 'Looks good, push it.' });
  await new Promise(r => setTimeout(r, 0));
  assert.match(get('said').textContent, /Sample only/);

  on.click({ target: { closest: sel => (sel === '[data-need]' ? { dataset: { need: 'msg_sample_1' } } : null) } });
  const msgDlg = dialogs.at(-1);
  msgDlg.submit('done');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(fakes.document.title, '(9) Fleet Controller');
  assert.ok(!get('triage').innerHTML.includes('msg_sample_1'));

  // Sample Board, Topology, and Activity show Jay instead of You, and each agent's job beside its name.
  press('1');
  const board = get('board').innerHTML;
  assert.ok(board.includes('product manager') && board.includes('backend engineer') && board.includes('← Jay'));
  assert.ok(!board.includes('>You<') && !board.includes('← You'));

  press('2');
  chooseLens('map');
  const topo = get('topo').innerHTML;
  assert.ok(topo.includes('>Jay</text>') && topo.includes('aria-label="Jay, Requests and answers"'));
  assert.ok(topo.includes('aria-label="opencode-pm, product manager') && topo.includes('aria-label="anvil, backend engineer'));
  assert.ok(!topo.includes('>You</text>') && !topo.includes('aria-label="You"'));

  press('3');
  const act = get('activity').innerHTML;
  assert.ok(act.includes('>Jay<') && get('act-chips').innerHTML.includes('Jay did'));
  assert.ok(act.includes('product manager') && act.includes('product tester'));
  assert.ok(!act.includes('>You<') && !get('act-chips').innerHTML.includes('You did'));
  press('1');

  // Hostile text in an opened inbox item is escaped as literal characters.
  const p = ask({
    title: 'Message from anvil',
    message: 'From: anvil\nLine 1\n<img src=x onerror=alert(1)>',
    fields: [{ id: 'text', label: 'Reply', required: true, rows: 4 }],
    actions: [{ id: 'answer', label: 'Answer', tone: 'go' }, { id: 'done', label: 'Done', free: true }],
  });
  const hostileDlg = dialogs.at(-1);
  assert.ok(hostileDlg.innerHTML.includes('&#60;img src=x onerror=alert(1)&#62;'));
  assert.ok(!hostileDlg.innerHTML.includes('<img src=x'));
  hostileDlg.submit('');
  await p;
});

test('sample agent filter and project choice restore from the same browser storage on reload', async () => {
  storage.set('fleet-controller-agent-filter', 'project');
  storage.set('fleet-controller-agent-project', 'sample-api');
  await import('../public/controller.js?filter-reload-test');
  assert.match(get('show-chips').innerHTML, /class="chip active" id="board-filter-project"/);
  assert.ok(get('show-chips').innerHTML.includes('value="sample-api" selected'));
  assert.ok(get('board').innerHTML.includes('seat:sample-api:tkt_sample1'));
  assert.ok(!get('board').innerHTML.includes('seat:sample-web:tkt_sample5'));
});
