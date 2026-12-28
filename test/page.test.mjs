// The real page code on made-up data, with just enough of a fake browser to read what it draws.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const on = {}, elements = new Map(), dialogs = [];
const element = () => ({
  dataset: {}, style: {}, innerHTML: '', textContent: '', scrollTop: 0, classList: { add() {}, remove() {}, toggle() {} },
  contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener() {}, showModal() {},
  getBoundingClientRect: () => ({ width: 1000, height: 600 }),
});
const get = id => elements.get(id) || elements.set(id, element()).get(id);
const fakes = {
  document: {
    activeElement: null, hidden: false, getElementById: get, querySelector: () => null, querySelectorAll: () => [],
    addEventListener: (type, f) => { on[type] = f; }, createElement: element, body: { append: d => dialogs.push(d) },
  },
  location: { search: '?sample', hash: '' }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem() {} },
  matchMedia: q => ({ matches: q.includes('reduced-motion') }), addEventListener() {},
};
for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
await import('../public/controller.js');

const press = key => on.keydown({ key, target: {}, preventDefault() {} });
const choose = agent => on.click({ target: { closest: sel => (sel === '[data-agent]' ? { dataset: { agent } } : null) } });
const card = id => get('board').innerHTML.split('<article ').find(x => x.includes(`data-agent="${id}"`));
const node = id => get('topo').innerHTML.split('<g class="t-node').find(x => x.includes(`data-agent="${id}"`));
const label = html => html.match(/aria-label="([^"]*)"/)[1];
const has = (html, ...words) => words.map(w => html.includes(w));

test('a card and a node show working, blocked, or both, in words and in signs', () => {
  const want = { anvil: [true, false], agy: [true, false], wire: [false, true], forge: [true, true], 'opencode-pm': [false, false] };
  for (const [view, find, outline] of [['1', card, 'is-working'], ['2', node, ' working']]) {
    press(view);
    for (const [id, [working, blocked]] of Object.entries(want)) {
      const html = find(id);
      assert.deepEqual(has(html, outline, '>Working', 'blocked', 'stop-sign', 'Blocked'), [working, working, blocked, blocked, blocked], `${id} in view ${view}`);
      assert.deepEqual(has(label(html), 'Working', 'Blocked'), [working, blocked], `${id} label in view ${view}`);
      // A dimmed outline would be as faint as the old one.
      if (working || blocked) assert.doesNotMatch(html.slice(0, 80), / dim/);
    }
  }
  press('1');
  assert.match(get('tally').textContent, /^4 working/);
});

test('an agent that is both keeps every sign when selected, and its controls treat it as working', () => {
  choose('forge');
  assert.deepEqual(has(get('insp-head').innerHTML, '>Working<', 'Blocked<', 'stop-sign'), [true, true, true]);
  assert.match(card('forge'), /class="card selected is-working is-blocked"/);
  press('2');
  assert.deepEqual(has(node('forge'), ' selected working blocked', 't-ring', 't-focus', 't-bar'), [true, true, true, true]);
  assert.equal(node('anvil').includes('t-ring'), false);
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

test('opening an agent card in sample mode shows its ticket and sample inbox without fetching', () => {
  choose('forge');
  assert.equal(get('hover-card').hidden, false);
  assert.match(get('hover-card').innerHTML, /tkt_sample4/);
  assert.match(get('hover-card').innerHTML, /standing-inbox message/);
  assert.match(get('hover-card').innerHTML, /not ticket or project sessions/);
});

test('the hover card opens on pointer, focus, and tap, and closes on Escape or leaving', () => {
  const target = { dataset: { agent: 'forge' }, getBoundingClientRect: () => ({ left: 10, bottom: 40 }), contains: () => false,
    closest: selector => selector.includes('data-agent') ? target : null };
  on.pointerover({ target });
  assert.equal(get('hover-card').hidden, false, 'pointer opens');
  on.pointerout({ target, relatedTarget: null });
  assert.equal(get('hover-card').hidden, true, 'moving away closes');
  on.focusin({ target });
  assert.equal(get('hover-card').hidden, false, 'keyboard focus opens');
  on.keydown({ key: 'Escape', target: {}, preventDefault() {} });
  assert.equal(get('hover-card').hidden, true, 'Escape closes');
  on.click({ target: { closest: selector => selector === '[data-agent]' ? target : null } });
  assert.equal(get('hover-card').hidden, false, 'tap/click opens');
});
