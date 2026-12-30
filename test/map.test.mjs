import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN, HUMAN_NAME, active, curve, jobOf, layout, lines, mainRole, moves, needs, parseInboxItem, stations } from '../public/controller-map.js';
import { sample } from '../public/controller-sample.js';

const now = Date.parse('2026-12-27T12:00:00Z');
const data = sample(now);
const state = (extra, agent = {}) => stations({ agents: [{ agent: 'a', roles: [{ role: 'be', enabled: true }], lane_up: true, ...agent }], ...extra }, now)[0].state;
const row = (idle, min) => ({ context: [{ agent: 'a', idle, last_at: new Date(now - min * 60_000).toISOString(), tokens: 1, limit: 2 }] });

test('health says what is wrong, worst first', () => {
  assert.equal(state({}), 'idle');
  assert.equal(state(row(false, 1)), 'working');
  assert.equal(state(row(false, 11)), 'stuck');
  assert.equal(state({ tickets: [{ id: 't', state: 'blocked', hops: [{ agent: 'a' }] }] }), 'blocked');
  assert.equal(state({ ...row(true, 1), drivers: [{ sessions: [{ agent: 'a', state: 'error' }] }] }), 'failed');
  assert.equal(state(row(false, 1), { lane_up: false }), 'down');
  assert.equal(state({}, { roles: [{ role: 'be', enabled: false }] }), 'benched');
});

test('working and blocked are kept apart, so an agent can be both', () => {
  const flags = (extra, agent = {}) => {
    const s = stations({ agents: [{ agent: 'a', roles: [{ role: 'be', enabled: true }], lane_up: true, ...agent }], ...extra }, now)[0];
    return { working: s.working, blocked: s.blocked };
  };
  // Blocked goes by the newest hop: the earlier seat on the same ticket is not blocked.
  const tickets = [{ id: 't', state: 'blocked', hops: [{ agent: 'z' }, { agent: 'a' }] }];
  assert.deepEqual(flags({ ...row(false, 1), tickets }), { working: true, blocked: true });
  assert.deepEqual(flags({ ...row(false, 11), tickets }), { working: true, blocked: true });
  assert.deepEqual(flags({ ...row(true, 1), tickets }), { working: false, blocked: true });
  assert.deepEqual(flags(row(false, 1)), { working: true, blocked: false });
  assert.deepEqual(flags({ ...row(false, 1), tickets: [{ id: 't', state: 'blocked', hops: [{ agent: 'a' }, { agent: 'z' }] }] }), { working: true, blocked: false });
  assert.deepEqual(flags(row(false, 11)), { working: true, blocked: false });
  assert.deepEqual(flags({}), { working: false, blocked: false });
  assert.equal(flags(row(false, 1), { lane_up: false }).working, false);
  assert.equal(flags({ ...row(false, 1), drivers: [{ sessions: [{ agent: 'a', state: 'error' }] }] }).working, false);
});

test('the sample has an agent working, one blocked and one that is both', () => {
  const kinds = stations(data, now).map(s => `${s.working}/${s.blocked}`);
  for (const kind of ['true/false', 'false/true', 'true/true']) assert.ok(kinds.includes(kind), kind);
});

test('ticket stages and messages both become moves, newest first', () => {
  const list = moves(data);
  assert.deepEqual(list.map(m => m.at), list.map(m => m.at).toSorted((a, b) => b - a));
  assert.ok(list.some(m => m.kind === 'ticket' && m.from === HUMAN && m.to === 'opencode-pm'));
  assert.ok(list.some(m => m.kind === 'message' && m.from === 'opencode' && m.to === 'anvil'));
  assert.deepEqual(moves({ handshakes: [{ msg_id: 'x', sender: null, recipient: 'pt', created_at: 0 }] }), []);
});

test('repeat hand-offs share one line, and old ones drop off', () => {
  const m = (id, hours) => ({ id, kind: 'message', from: 'a', to: 'b', at: now - hours * 3600_000 });
  const [only, ...rest] = lines([m(1, 1), m(2, 2), m(3, 30)], now);
  assert.equal(rest.length, 0);
  assert.equal(only.count, 2);
});

test('the tray lists approvals, blocked tickets, inbox items, questions and lost messages', () => {
  assert.deepEqual(needs(data).map(n => n.kind), ['Approval', 'Blocked', 'Blocked', 'Inbox', 'Alert', 'Inbox', 'Inbox', 'Inbox']);
  assert.equal(needs({ handshakes: [{ msg_id: 'm', sender: 'pm', recipient: HUMAN, state: 'sent', topic: 'q', created_at: now }] })[0].kind, 'Question');
  assert.equal(needs({ handshakes: [{ msg_id: 'm', recipient: 'pt', state: 'dead', topic: 't' }] })[0].kind, 'Undelivered');
});

test('inbox parsing strips rules and headers, skips rules-only items, guards alerts, and deduplicates handshakes', () => {
  const rulesOnly = {
    id: 'msg_rules',
    sessionID: 'ses_human-supervisor_inbox_home',
    time: { created: now },
    payload: { text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- rule 1\n---\n' },
  };
  assert.equal(parseInboxItem(rulesOnly), null);

  const withHeaders = {
    id: 'msg_hdr',
    sessionID: 'ses_human-supervisor_inbox_home',
    time: { created: now - 120_000 },
    payload: {
      text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- rule 1\n---\nFrom: anvil | Ticket: tkt_1 | Topic: Build status\nFirst real line\n<img src=x onerror=alert(1)>\n[fleet-admission:00000000-0000-0000-0000-000000000001]',
    },
  };
  const parsed = parseInboxItem(withHeaders, new Set(['anvil', 'wire']));
  assert.equal(parsed.sender, 'anvil');
  assert.equal(parsed.replyTo, 'anvil');
  assert.equal(parsed.topic, 'Build status');
  assert.equal(parsed.firstLine, 'First real line');
  assert.ok(parsed.body.includes('<img src=x onerror=alert(1)>'));
  assert.ok(!parsed.body.includes('Fleet rules (FLEET.md'));
  assert.ok(!parsed.body.includes('fleet-admission'));

  const noTopic = parseInboxItem({ id: 'msg_notopic', time: { created: now }, payload: { text: 'From: anvil\nOne-line secret message' } }, new Set(['anvil']));
  assert.equal(noTopic.topic, null);
  assert.equal(noTopic.firstLine, 'One-line secret message');

  const noFrom = parseInboxItem({ id: 'msg_nofrom', time: { created: now }, payload: { text: 'Plain message' } });
  assert.equal(noFrom.replyTo, null);
  assert.equal(noFrom.firstLine, 'Plain message');

  const alertKnown = parseInboxItem({
    id: 'msg_alert1',
    time: { created: now },
    payload: { text: 'From: fleet-api\nESCALATION m1: wire missed.\n- intended recipient: wire (lane claude-cli)\n- original sender: pm; topic: Build check' },
  }, new Set(['wire']));
  assert.equal(alertKnown.isAlert, true);
  assert.equal(alertKnown.replyTo, null);
  assert.equal(alertKnown.aboutAgent, 'wire');
  assert.equal(alertKnown.topic, 'Build check');

  const alertUnknown = parseInboxItem({
    id: 'msg_alert2',
    time: { created: now },
    payload: { text: 'From: fleet-api\nESCALATION m2: rogue missed.\n- intended recipient: rogue (lane claude-cli)' },
  }, new Set(['wire']));
  assert.equal(alertUnknown.aboutAgent, null);

  const deduped = needs({
    agents: [{ agent: 'po-agent', roles: [] }],
    inbox: [{ id: 'msg_dup', sessionID: 'ses_human-supervisor_inbox_home', time: { created: now }, payload: { text: 'From: po-agent\nShip it?' } }],
    handshakes: [{ msg_id: 'send_dup', item_id: 'msg_dup', sender: 'po-agent', recipient: HUMAN, state: 'sent', topic: 'Ship it?', created_at: now }],
  });
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].kind, 'Inbox');
  assert.equal(deduped[0].handshakeId, 'send_dup');
});

test('unterminated Fleet rules headers preserve messages without exposing rules text', () => {
  const unclosedWithFrom = parseInboxItem({
    id: 'msg_unclosed_from',
    time: { created: now },
    payload: {
      text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- secret rule 1\nFrom: anvil | Topic: Check\nFirst real line\n---\nSecond paragraph',
    },
  }, new Set(['anvil']));
  assert.notEqual(unclosedWithFrom, null);
  assert.equal(unclosedWithFrom.sender, 'anvil');
  assert.equal(unclosedWithFrom.replyTo, 'anvil');
  assert.equal(unclosedWithFrom.topic, 'Check');
  assert.equal(unclosedWithFrom.firstLine, 'First real line');
  assert.ok(unclosedWithFrom.body.includes('Second paragraph'));
  assert.ok(!unclosedWithFrom.body.includes('Fleet rules') && !unclosedWithFrom.body.includes('secret rule 1'));

  const unclosedAmbiguous = parseInboxItem({
    id: 'msg_unclosed_ambiguous',
    time: { created: now },
    payload: {
      text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- secret rule 1\nCould be message or rule',
    },
  });
  assert.notEqual(unclosedAmbiguous, null);
  assert.ok(unclosedAmbiguous.firstLine.length > 0);
  assert.ok(!unclosedAmbiguous.firstLine.includes('Fleet rules') && !unclosedAmbiguous.firstLine.includes('secret rule 1'));
  assert.ok(!unclosedAmbiguous.body.includes('Fleet rules') && !unclosedAmbiguous.body.includes('secret rule 1'));
  assert.equal(unclosedAmbiguous.firstLine, unclosedAmbiguous.body);

  const unclosedHeaderOnly = parseInboxItem({
    id: 'msg_unclosed_only',
    time: { created: now },
    payload: {
      text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):',
    },
  });
  assert.notEqual(unclosedHeaderOnly, null);
  assert.ok(unclosedHeaderOnly.firstLine.length > 0);
  assert.ok(!unclosedHeaderOnly.firstLine.includes('Fleet rules'));

  const unclosedAfterFrom = parseInboxItem({
    id: 'msg_unclosed_after_from',
    time: { created: now },
    payload: {
      text: 'From: anvil | Topic: Check\nFleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- secret rule 1\nAmbiguous line',
    },
  }, new Set(['anvil']));
  assert.equal(unclosedAfterFrom.sender, 'anvil');
  assert.equal(unclosedAfterFrom.replyTo, 'anvil');
  assert.equal(unclosedAfterFrom.topic, 'Check');
  assert.ok(unclosedAfterFrom.firstLine.length > 0);
  assert.ok(!unclosedAfterFrom.firstLine.includes('Fleet rules') && !unclosedAfterFrom.firstLine.includes('secret rule 1'));
  assert.ok(!unclosedAfterFrom.body.includes('Fleet rules') && !unclosedAfterFrom.body.includes('secret rule 1'));
});

test('every station has its own place inside the map', () => {
  const list = stations(data, now);
  const L = layout(active(list, lines(moves(data), now), now));
  assert.equal(new Set(L.nodes.map(n => `${n.x},${n.y}`)).size, list.length + 1);
  for (const n of L.nodes) assert.ok(n.x > 0 && n.x < L.width && n.y > 34 && n.y < L.height);
  assert.match(curve(L.nodes[0], L.nodes[1]).d, /^M[-\d.]+ [-\d.]+Q/);
});

test('the person is not also an agent, and unknown usage is not zero', () => {
  const list = stations({ agents: [{ agent: HUMAN, roles: [] }, { agent: 'a', roles: [] }] }, now);
  assert.deepEqual(list.map(s => [s.id, s.today]), [['a', null]]);
});

test('lines both ways between two agents do not lie on each other', () => {
  const a = { x: 100, y: 300 }, b = { x: 700, y: 300 }, middle = { x: 400, y: 300 }, taken = [];
  curve(a, b, 'message', { others: [middle], height: 600, taken });
  curve(b, a, 'message', { others: [middle], height: 600, taken });
  assert.ok(Math.hypot(taken[0].x - taken[1].x, taken[0].y - taken[1].y) >= 45);
});

test('a benched agent keeps its role, so it can be brought back', () => {
  const of = roles => stations({ agents: [{ agent: 'a', roles }] }, now)[0];
  const off = of([{ role: 'pt', enabled: false }]);
  assert.deepEqual([off.role, off.column, off.on, off.state], ['pt', of([{ role: 'pt', enabled: true }]).column, false, 'benched']);
  const part = of([{ role: 'pt', enabled: false }, { role: 'be', enabled: true }]);
  assert.deepEqual([part.role, part.on, part.hasRole], ['be', true, true]);
  assert.equal(of([]).hasRole, false);
});

test('a role counts as on only when enabled is true', () => {
  const of = roles => stations({ agents: [{ agent: 'a', roles }] }, now)[0];
  const unset = of([{ role: 'qa' }]);
  assert.deepEqual([unset.role, unset.on, unset.state], ['qa', false, 'benched']);
  assert.equal(of([{ role: 'be' }, { role: 'qa', enabled: true }]).role, 'qa');
});

test('HUMAN_NAME is Jay while HUMAN stays human-supervisor, and jobOf handles known and missing roles', () => {
  assert.equal(HUMAN, 'human-supervisor');
  assert.equal(HUMAN_NAME, 'Jay');
  const L = layout([], { person: true });
  assert.deepEqual(L.nodes.map(n => [n.id, n.name, n.job]), [['human-supervisor', 'Jay', null]]);

  assert.equal(jobOf('sr'), 'senior engineer');
  assert.equal(jobOf('pm'), 'product manager');
  assert.equal(jobOf(''), null);
  assert.equal(jobOf(null), null);

  const list = stations({
    agents: [
      { agent: 'claude', roles: [{ role: 'sr', enabled: true }] },
      { agent: 'pt-luna', roles: [] },
      { agent: 'benched-pt', roles: [{ role: 'pt', enabled: false }] },
    ],
  }, now);
  assert.deepEqual(list.map(s => [s.id, s.role, s.job, s.hasRole]), [
    ['claude', 'sr', 'senior engineer', true],
    ['pt-luna', null, null, false],
    ['benched-pt', 'pt', 'product tester', true],
  ]);
  assert.equal(mainRole({ agent: 'pt-luna', roles: [] }), null);
});
