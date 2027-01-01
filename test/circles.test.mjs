import test from 'node:test';
import assert from 'node:assert/strict';
import { flow, flows } from '../public/circles-data.js';

const now = Date.now();
const ago = minutes => new Date(now - minutes * 60_000).toISOString();
const hop = (stage, agent, mins, result = 'done') => ({ stage, agent, started: ago(mins), finished: ago(mins - 1), state: 'done', model: 'vendor/model-x', outcome: { value: result } });

test('ticket rows sort blocked, running, then recent merged newest first and exclude old merged', () => {
  const list = flows([
    { id: 'done-old', state: 'done', updated_at: ago(400), hops: [] },
    { id: 'done-new', state: 'done', updated_at: ago(1), hops: [] },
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
    hop('route', 'pm', 20, 'FAIL'), hop('build', 'fe', 19, 'failed'),
    hop('test', 'pt', 18, 'REJECT'), hop('test', 'pt', 17, 'BLOCKED'),
    hop('decide', 'pm', 16, 'REJECT'), hop('build', 'fe', 15, 'failed'),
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
