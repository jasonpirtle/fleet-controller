import test from 'node:test';
import assert from 'node:assert/strict';
import { flow, flows } from '../public/circles-data.js';
import { renderCircles, updateCircleClocks } from '../public/controller-circles.js';

const now = Date.now();
const ago = minutes => new Date(now - minutes * 60_000).toISOString();
const hop = (stage, agent, mins, result = 'done') => ({ stage, agent, started: ago(mins), finished: ago(mins - 1), state: 'done', model: 'vendor/model-x', outcome: { value: result } });

test('ticket rows sort blocked, running, then recent merged newest first and exclude old merged', () => {
  const list = flows([
    { id: 'done-old', state: 'done', finished: ago(420), updated: ago(420), hops: [] },
    { id: 'done-new', state: 'done', finished: ago(60), updated: ago(60), hops: [] },
    { id: 'open', state: 'open', created_at: ago(20), hops: [hop('build', 'fe', 10)] },
    { id: 'blocked', state: 'blocked', created_at: ago(30), hops: [] },
  ], now);
  assert.deepEqual(list.map(row => row.id), ['blocked', 'open', 'done-new']);
});

test('one flow retains retry history, identifies the current try, and keeps per-stage outcomes', () => {
  const row = flow({ id: 'tkt_retry', workspace: 'project', request: 'Retry work', state: 'open', created_at: ago(40), hops: [
    hop('route', 'pm', 38), hop('build', 'fe', 34), hop('test', 'pt', 30, 'FAIL'),
    hop('build', 'fe', 25), hop('test', 'pt', 20, 'BLOCKED'), { ...hop('build', 'fe', 2), state: 'running', finished: undefined },
  ] });
  assert.equal(row.steps.build.rounds, 3);
  assert.equal(row.steps.build.state, 'live');
  assert.equal(row.tries.length, 6);
  assert.deepEqual(row.trouble.test, { 'sent back': 1, blocked: 1 });
  assert.equal(row.title, 'Retry work');
});

test('merged trouble excludes pm decisions and distinguishes sent back, blocked and stopped', () => {
  const row = flow({ id: 'tkt_all', state: 'done', request: 'All issues', hops: [
    hop('route', 'pm', 20, 'FAIL'), { ...hop('build', 'fe', 19, 'failed'), state: 'failed' },
    hop('test', 'pt', 18, 'REJECT'), hop('test', 'pt', 17, 'BLOCKED'),
    hop('decide', 'pm', 16, 'REJECT'), { ...hop('build', 'fe', 15, 'failed'), state: 'failed' },
  ] });
  assert.deepEqual(row.trouble, { build: { stopped: 2 }, test: { 'sent back': 1, blocked: 1 } });
});

test('hostile project, ticket, and agent strings remain data for the escaped renderer', () => {
  const row = flow({ id: '<img src=x>', workspace: 'a&b', request: '<script>x</script>', state: 'blocked', error: '<b>blocked</b>', hops: [hop('build', '<svg onload=x>', 5)] });
  assert.equal(row.id, '<img src=x>');
  assert.equal(row.project, 'a&b');
  assert.equal(row.steps.build.who, '<svg onload=x>');
  assert.match(row.why, /<b>/);
});

test('Circles render requested rows, clocks, retry/problem labels, and safely escaped details', () => {
  const broken = { id: '<ticket>', workspace: '<project>', request: 'All problems\nDetailed <description>', state: 'done', finished: ago(1), updated: ago(1), hops: [
    hop('route', 'pm', 30), { ...hop('build', '<builder>', 27, 'failed'), state: 'failed' }, hop('test', 'pt', 24, 'FAIL'),
    hop('build', '<builder>', 20), hop('test', 'pt', 16, 'BLOCKED'), hop('decide', 'po', 12, 'REJECT'),
  ] };
  const work = { id: 'tkt_running', workspace: 'demo', request: 'Running ticket', state: 'open', created_at: ago(20), hops: [
    hop('build', 'fe', 9), { ...hop('build', 'fe', 2), state: 'running', finished: undefined },
  ] };
  const clockNode = { dataset: { circleClock: String(now - 3000) }, textContent: '' };
  const agentClock = { dataset: { circleAgentClock: String(now - 3000) }, textContent: '' };
  const totalNode = { dataset: { circleTotal: String(now - 10000) }, textContent: '' };
  const host = {
    innerHTML: '', firstElementChild: null,
    querySelector: selector => selector === '.circle-close' ? { focus() {} } : null,
    addEventListener(type, fn) { this[type] = fn; },
  };
  const hint = { textContent: '' };
  const row = { dataset: { circleRow: 'tkt_running' }, closest: selector => selector === '[data-circle-row]' ? row : null, focus() { canvas.focusin({ target: row }); } };
  const button = { dataset: { circleDetails: '<ticket>' }, closest: selector => selector === '[data-circle-details]' ? button : null, click() { canvas.click({ target: button }); } };
  const canvas = {
    ownerDocument: { addEventListener(type, fn) { this[type] = fn; } },
    addEventListener(type, fn) { this[type] = fn; },
    querySelector: selector => selector === '#circle-hint' ? hint : selector === '.circle-dialog-host' ? host : null,
    querySelectorAll: selector => selector === '[data-circle-row]' ? [row] : selector === '[data-circle-details]' ? [button] : selector.includes('data-circle-clock') ? [clockNode, agentClock, totalNode] : [],
    set innerHTML(value) { this.markup = value; },
    get innerHTML() { return this.markup; },
  };
  const model = flows([broken, work], now);
  renderCircles(canvas, model, now);
  assert.ok(canvas.innerHTML.indexOf('tkt_running') < canvas.innerHTML.indexOf('&#60;ticket&#62;'));
  for (const label of ['Plan', 'Build', 'Test', 'Accept', 'Merged', 'sent back 1 time', 'blocked once', 'stopped 1 time', '2nd try']) assert.ok(canvas.innerHTML.includes(label), label);
  assert.ok(canvas.innerHTML.includes('aria-label="All problems, &#60;ticket&#62;, &#60;project&#62;"'));
  assert.ok(!canvas.innerHTML.includes('<builder>') && !canvas.innerHTML.includes('<description>'));
  assert.doesNotMatch(canvas.innerHTML, /\sstyle=/);
  button.click();
  assert.match(host.innerHTML, /Detailed &#60;description&#62;/);
  assert.match(host.innerHTML, /vendor&#47;model-x|model-x/);
  assert.match(host.innerHTML, /REJECT/);
  row.focus();
  assert.equal(hint.textContent, 'Running ticket');
  updateCircleClocks(canvas, now + 1000);
  assert.equal(clockNode.textContent, '0m 04s');
  assert.equal(agentClock.textContent, '0m 04s');
  assert.equal(totalNode.textContent, '0m 11s');
  canvas.keydown({ key: 'Escape' });
  assert.equal(host.innerHTML, '');
});

test('real ticket fields show one-hour merged rows, exclude seven-hour rows, and redraws wire one click once', () => {
  const oneHour = { id: 'tkt-real-hour', workspace: 'real', request: 'Recent merge', state: 'done', finished: ago(60), updated: ago(60), hops: [] };
  const sevenHours = { id: 'tkt-real-old', workspace: 'real', request: 'Old merge', state: 'done', finished: ago(420), updated: ago(420), hops: [] };
  assert.deepEqual(flows([oneHour, sevenHours], now).map(item => item.id), ['tkt-real-hour']);
  let opens = 0, hostMarkup = '';
  const handlers = {};
  const host = { firstElementChild: null, querySelector: () => ({ focus() {} }), set innerHTML(value) { opens++; hostMarkup = value; }, get innerHTML() { return hostMarkup; } };
  const content = { innerHTML: '' };
  const canvas = {
    ownerDocument: { addEventListener(type, fn) { handlers[`doc:${type}`] = (handlers[`doc:${type}`] || 0) + 1; } },
    addEventListener(type, fn) { handlers[type] = (handlers[type] || 0) + 1; handlers[`${type}:fn`] = fn; },
    querySelector(selector) { return selector === '.circle-content' ? content : selector === '.circle-dialog-host' ? host : null; },
  };
  renderCircles(canvas, flows([oneHour], now), now);
  for (let i = 0; i < 20; i++) renderCircles(canvas, flows([oneHour], now + i), now + i);
  assert.equal(handlers.click, 1);
  assert.equal(handlers['doc:pointerdown'], 1);
  handlers['click:fn']({ target: { closest: selector => selector === '[data-circle-details]' ? { dataset: { circleDetails: 'tkt-real-hour' } } : null } });
  assert.match(host.innerHTML, /Recent merge/);
  assert.equal(opens, 1);
});

test('finished totals use created-to-finished time while open and blocked totals keep ticking', () => {
  const created = now - 150 * 60_000, finished = now - 50 * 60_000;
  const realFinished = { id: 'tkt_finished_total', workspace: 'real', request: 'Finished ticket', state: 'done', created, finished, updated: finished, hops: [] };
  const open = { id: 'tkt_open_total', workspace: 'real', request: 'Open ticket', state: 'open', created, hops: [] };
  const blocked = { id: 'tkt_blocked_total', workspace: 'real', request: 'Blocked ticket', state: 'blocked', created, hops: [] };
  let markup = '', totalNodes = [];
  const canvas = {
    querySelector: () => null,
    querySelectorAll: selector => selector.includes('data-circle-total') ? totalNodes : [],
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
    set innerHTML(value) {
      markup = value;
      totalNodes = [...value.matchAll(/data-circle-total="(\d+)">([^<]*)/g)].map(match => ({ dataset: { circleTotal: match[1] }, textContent: match[2] }));
    },
    get innerHTML() { return markup; },
  };
  const finishedFlow = flows([realFinished], now);
  renderCircles(canvas, finishedFlow, now);
  assert.match(markup, /Total <span>1h 40m<\/span>/);
  assert.equal(totalNodes.length, 0);
  updateCircleClocks(canvas, now + 60 * 60_000);
  renderCircles(canvas, finishedFlow, now + 60 * 60_000);
  assert.match(markup, /Total <span>1h 40m<\/span>/);
  const activeFlows = flows([open, blocked], now);
  renderCircles(canvas, activeFlows, now);
  assert.equal(totalNodes.length, 2);
  updateCircleClocks(canvas, now + 60 * 60_000);
  assert.ok(totalNodes.every(node => node.textContent === '3h 30m'));
});

test('Circles render the exact empty state and keep prior ticket rows visible on read error', () => {
  const canvas = {
    ownerDocument: { addEventListener() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    set innerHTML(value) { this.markup = value; },
    get innerHTML() { return this.markup; },
  };
  renderCircles(canvas, [], now);
  assert.match(canvas.innerHTML, /Nothing is being built/);
  const cached = flows([{ id: 'tkt_cached', workspace: 'project', request: 'Cached row', state: 'open', created_at: ago(2), hops: [] }], now);
  renderCircles(canvas, cached, now, true);
  assert.match(canvas.innerHTML, /Cannot read tickets from fleet-api\. Showing the last rows\./);
  assert.match(canvas.innerHTML, /tkt_cached/);
});
