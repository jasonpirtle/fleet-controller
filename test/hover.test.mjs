import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityHtml, currentTickets, inboxState } from '../public/controller-hover.js';

test('current tickets exclude closed tickets and match builder or reviewer only', () => {
  const tickets = [
    { id: 'open', state: 'build', builder: 'agent' },
    { id: 'review', state: 'test', reviewer: 'agent' },
    { id: 'done', state: 'done', builder: 'agent' },
    { id: 'cancelled', state: 'cancelled', reviewer: 'agent' },
  ];
  assert.deepEqual(currentTickets(tickets, 'agent').map(t => t.id), ['open', 'review']);
  assert.deepEqual(currentTickets(tickets, 'other'), []);
});

test('PR links are escaped, constrained to GitHub, and require a certain repo for numbers', () => {
  const safe = activityHtml('<img> PR #116', null);
  assert.match(safe, /&#60;img&#62;/);
  assert.doesNotMatch(safe, /<img>/);
  assert.doesNotMatch(safe, /href=.*pull\/116/);
  assert.match(activityHtml('PR #116', 'fleet-api'), /href="https:\/\/github\.com\/jasonpirtle\/fleet-api\/pull\/116"/);
  assert.match(activityHtml('[review](https://github.com/jasonpirtle/aIOS/pull/4)', null), /target="_blank" rel="noopener noreferrer"/);
  assert.match(activityHtml('https://evil.example/a/pull/2', null), /https:\/\/evil\.example/);
  assert.doesNotMatch(activityHtml('https://evil.example/a/pull/2', null), /<a /);
});

test('standing inbox reports missing sessions and failed reads, and skips tool-only messages', () => {
  assert.deepEqual(inboxState(null, undefined), {
    state: 'no-session', message: 'No session is available for this agent.', messages: [],
  });
  assert.deepEqual(inboxState('session-1', { ok: false }), {
    state: 'error', message: 'Could not read messages.', messages: [],
  });
  const ready = inboxState('session-1', { ok: true, data: [
    { role: 'assistant', content: [{ type: 'tool-call', name: 'shell' }] },
    { role: 'user', text: '<unsafe>' },
    { role: 'assistant', text: 'latest' },
  ] });
  assert.deepEqual(ready.messages, [{ who: 'user', text: '<unsafe>' }, { who: 'assistant', text: 'latest' }]);
});
