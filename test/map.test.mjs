import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMM_COLORS, HUMAN, HUMAN_NAME, SIZE, STAGE_COLORS, active, circleCurve, circleLayout, constellationLayout, curve, jobOf, layout, lines, mainRole, moves, needs, parseInboxItem, pipelineModel, stations, ticketSeats } from '../public/controller-map.js';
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

test('ticket seats are distinct per project and session, without aliasing named agents', () => {
  const agents = [{ agent: 'fe-agent', roles: [{ role: 'fe', enabled: true }], model: 'anthropic/claude', lane_up: true }];
  const tickets = [
    { id: 'tkt_api', workspace: 'api', request: 'Fix API', state: 'open', hops: [{ stage: 'build', agent: 'fe', state: 'running', session_id: 'sid-api', model: 'openai/test', started: now }] },
    { id: 'tkt_web', workspace: 'web', request: 'Fix web', state: 'open', hops: [{ stage: 'test', agent: 'fe', state: 'running', session_id: 'sid-web', model: 'openai/test', started: now }] },
    { id: 'tkt_ended', workspace: 'old', state: 'open', hops: [{ stage: 'build', agent: 'pe', state: 'done', session_id: 'sid-ended' }] },
    { id: 'tkt_done', workspace: 'done', state: 'done', hops: [{ stage: 'build', agent: 'be', state: 'running', session_id: 'sid-done' }] },
    { id: 'tkt_cancelled', workspace: 'cancelled', state: 'cancelled', hops: [{ stage: 'build', agent: 'pm', state: 'running', session_id: 'sid-cancelled' }] },
    { id: 'tkt_next', workspace: 'next', state: 'open', hops: [{ stage: 'build', agent: 'fe', state: 'running', session_id: 'sid-old' }, { stage: 'test', agent: 'pt', state: 'running', session_id: 'sid-next' }] },
    { id: 'tkt_named', workspace: 'named', state: 'open', hops: [{ stage: 'build', agent: 'fe-agent', state: 'running', session_id: 'sid-named' }] },
  ];
  const seats = ticketSeats(tickets, agents);
  assert.deepEqual(seats.map(s => [s.name, s.workspace, s.stage, s.ticket, s.session]), [
    ['fe', 'api', 'build', 'tkt_api', 'sid-api'],
    ['fe', 'web', 'test', 'tkt_web', 'sid-web'],
    ['pe', 'old', 'build', 'tkt_ended', 'sid-ended'],
    ['fe', 'next', 'build', 'tkt_next', 'sid-old'],
    ['pt', 'next', 'test', 'tkt_next', 'sid-next'],
  ]);
  assert.ok(seats.filter(s => s.working).every(s => s.state === 'working' && !s.blocked));
  assert.ok(seats.filter(s => s.done).every(s => s.state === 'done'));
  assert.equal(ticketSeats([{ id: 'tkt_named_seat', state: 'open', hops: [{ agent: 'fe-agent', state: 'running' }] }], agents).length, 0);
  const mapped = stations({ agents, tickets, context: [{ agent: 'fe-agent', session_id: 'named-session', idle: true, last_at: now }] }, now);
  assert.equal(mapped.find(s => s.id === 'fe-agent').session, 'named-session');
  assert.ok(!mapped.find(s => s.id === 'fe-agent').seat);
  assert.equal(mapped.filter(s => s.seat).length, 5);
});

test('sample data has two projects being worked by the same ticket seat', () => {
  const seats = stations(data, now).filter(s => s.seat && s.name === 'fe');
  assert.deepEqual(seats.filter(s => s.working).map(s => [s.workspace, s.ticket]).sort(), [['sample-api', 'tkt_sample1'], ['sample-flow', 'tkt_sample_flow'], ['sample-web', 'tkt_sample5']]);
});

test('ticket hand-offs create ticket-scoped seat routes and preserve sender identity', () => {
  const ticket = { id: 'flow', workspace: 'one', from: 'claude-code-jay-session', request: 'Flow', state: 'open', hops: [
    { agent: 'pm', state: 'done', started: now - 4000 },
    { agent: 'fe', state: 'done', started: now - 3000 },
    { agent: 'pt', state: 'done', started: now - 2000 },
    { agent: 'fe', state: 'running', started: now - 1000 },
  ] };
  const seats = ticketSeats([ticket], [], now);
  const route = moves({ tickets: [ticket] });
  assert.deepEqual(seats.map(s => [s.name, s.done]), [['pm', true], ['fe', false], ['pt', true]]);
  assert.deepEqual([...route].reverse().map(m => [m.from, m.to]), [['claude-code-jay-session', 'pm'], ['pm', 'fe'], ['fe', 'pt'], ['pt', 'fe']]);
  assert.ok(route.every(m => m.sender === 'claude-code-jay-session'));
  assert.equal(route[0].sentBack, true, 'a repeated ticket recipient is identified as sent back');
  assert.equal(lines(route, now).length, 4);
  assert.equal(ticketSeats([{ ...ticket, id: 'cancel', state: 'cancelled' }], [], now).length, 0);
  assert.equal(ticketSeats([{ ...ticket, id: 'finished', state: 'done', finished_at: now - 31 * 60_000 }], [], now).length, 0);
  assert.equal(ticketSeats([{ ...ticket, id: 'recent', state: 'done', finished_at: now - 29 * 60_000 }], [], now).length, 3);
});

test('ticket stages and messages both become moves, newest first', () => {
  const list = moves(data);
  assert.deepEqual(list.map(m => m.at), list.map(m => m.at).toSorted((a, b) => b - a));
  assert.ok(list.some(m => m.kind === 'ticket' && m.from === HUMAN && m.to === 'opencode-pm'));
  assert.ok(list.some(m => m.kind === 'message' && m.from === 'opencode' && m.to === 'anvil'));
  const ticket = list.find(m => m.kind === 'ticket');
  assert.equal(ticket.request, data.tickets.find(t => t.id === ticket.ticket).request);
  const message = moves({ handshakes: [{ msg_id: 'msg_example', item_id: 'item_123', session_id: 'ses_one', sender: 'a', recipient: 'b', topic: 'msg_123456789', created_at: now }] })[0];
  assert.deepEqual([message.item_id, message.session_id, message.topic], ['item_123', 'ses_one', 'msg_123456789']);
  const idTopic = moves({ handshakes: [{ msg_id: 'send-example', item_id: 'lch_demo', sender: 'a', recipient: 'b', topic: 'send-114db0f9', created_at: now }] })[0];
  assert.equal(idTopic.text, 'Message, click to read');
  assert.equal(idTopic.item_id, 'lch_demo');
  assert.deepEqual(moves({ handshakes: [{ msg_id: 'x', sender: null, recipient: 'pt', created_at: 0 }] }), []);
});

test('repeat hand-offs share one line, and old ones drop off', () => {
  const m = (id, hours) => ({ id, kind: 'message', from: 'a', to: 'b', at: now - hours * 3600_000 });
  const [only, ...rest] = lines([m(1, 1), m(2, 2), m(3, 30)], now);
  assert.equal(rest.length, 0);
  assert.equal(only.count, 2);
  assert.deepEqual(only.moves.map(x => x.id), [1, 2]);
  assert.deepEqual(lines(only.moves, now)[0].moves.map(x => x.at), [now - 3600_000, now - 2 * 3600_000]);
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

test('topology keeps drawn box dimensions with 1, 13, and 31 stations', () => {
  for (const count of [1, 13, 31]) {
    const list = Array.from({ length: count }, (_, i) => ({ id: `agent-${i}`, name: `agent-${i}`, column: 'build' }));
    const L = layout(list, { minWidth: 390, minHeight: 300 });
    assert.equal(L.width, SIZE.width);
    assert.equal(L.nodes.length, count + 1);
    assert.ok(L.height >= 300);
    assert.deepEqual([SIZE.w, SIZE.h], [185, 82]);
  }
});

test('circle topology handles zero, one, two, and six stable ticket branches plus 31 idle agents', () => {
  const mkTicket = i => ({
    id: `tkt_circle_${i}`, workspace: `project-${i}`, request: `Work item ${i}`, stage: 'build', state: 'open',
    hops: [{ agent: 'pm', started: now - (100 - i) * 1000 }, { agent: 'fe', started: now - (90 - i) * 1000 }],
  });
  const mkSeats = tickets => tickets.flatMap(t => ['pm', 'fe'].map((name, i) => ({
    id: `seat:${t.workspace}:${t.id}${i ? '' : ':pm'}`, name, workspace: t.workspace, ticket: t.id, stage: i ? 'build' : 'plan',
    column: i ? 'build' : 'plan', seat: true, working: i === 1, state: i ? 'working' : 'done', job: `${name} job`,
  })));
  const idle = Array.from({ length: 31 }, (_, i) => ({ id: `idle-${i}`, name: `idle-${i}`, column: 'support', job: 'helper', state: 'idle', working: false }));
  const empty = circleLayout(idle, [], [], { minWidth: 1060 });
  assert.equal(empty.branches.length, 0);
  assert.ok(empty.nodes.some(n => n.id === HUMAN));
  assert.equal(empty.idleCount, 31);
  for (const count of [1, 2, 6]) {
    const tickets = Array.from({ length: count }, (_, i) => mkTicket(i));
    const links = tickets.map(t => ({ kind: 'message', from: 'pm', to: 'fe' }));
    const L = circleLayout([...mkSeats(tickets), ...idle], tickets, links, { minWidth: 1060 });
    assert.equal(L.branches.length, count);
    assert.ok(L.labels.some(box => box.kind === 'ticket-title' && box.ticket === 'tkt_circle_0'));
    assert.ok(L.width <= 1440, `${count} ticket branches fit desktop width`);
    assert.equal(L.nodes.find(n => n.id === HUMAN).x, L.centerX, 'Jay is horizontally centred');
    assert.equal(L.nodes.filter(n => n.seat).every(n => n.radius === L.circleR), true);
    for (let i = 0; i < L.nodes.length; i += 1) for (let j = i + 1; j < L.nodes.length; j += 1) {
      const a = L.nodes[i], b = L.nodes[j];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= (a.radius || L.circleR) + (b.radius || L.circleR), `${a.id} overlaps ${b.id}`);
    }
    for (let i = 0; i < L.labels.length; i += 1) for (let j = i + 1; j < L.labels.length; j += 1) {
      const a = L.labels[i], b = L.labels[j];
      const overlap = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      assert.equal(overlap, false, `${count} tickets: ${a.kind} (${a.x},${a.y},${a.width},${a.height}) and ${b.kind} (${b.x},${b.y},${b.width},${b.height}) label boxes do not overlap`);
    }
    for (const box of L.labels.filter(x => x.kind.startsWith('ticket-'))) for (const node of L.nodes) {
      const radius = (node.radius || L.circleR) + (node.working ? 11 : node.tokens != null ? 5 : 0);
      const dx = Math.max(box.x - node.x, 0, node.x - (box.x + box.width));
      const dy = Math.max(box.y - node.y, 0, node.y - (box.y + box.height));
      assert.ok(dx * dx + dy * dy >= radius * radius, `${count} tickets: ${box.kind} avoids ${node.id}'s rings`);
    }
    const crosses = (a, b, box) => {
      if (a[1] === b[1]) return a[1] >= box.y && a[1] <= box.y + box.height && Math.max(a[0], b[0]) > box.x && Math.min(a[0], b[0]) < box.x + box.width;
      if (a[0] === b[0]) return a[0] >= box.x && a[0] <= box.x + box.width && Math.max(a[1], b[1]) > box.y && Math.min(a[1], b[1]) < box.y + box.height;
      return false;
    };
    for (const path of [...L.branchPaths, ...L.linkPaths]) for (let i = 1; i < path.points.length; i += 1) {
      for (const box of L.labels) assert.equal(crosses(path.points[i - 1], path.points[i], box), false, `branch ${path.ticket} avoids ${box.kind}: ${JSON.stringify({ a: path.points[i - 1], b: path.points[i], box })}`);
    }
  }
  const two = [mkTicket(0), mkTicket(1)], extended = [...two, mkTicket(2)];
  const before = circleLayout(mkSeats(two), two);
  const after = circleLayout(mkSeats(extended), extended);
  for (const node of before.nodes.filter(n => n.seat)) {
    const again = after.nodes.find(n => n.id === node.id);
    assert.deepEqual([again.x, again.y], [node.x, node.y]);
  }
    assert.equal(STAGE_COLORS.plan, '#7c3aed');
    assert.deepEqual(COMM_COLORS, { ticket: '#38bdf8', message: '#a78bfa' });
  assert.notEqual(circleCurve({ x: 1, y: 1, radius: 20 }, { x: 200, y: 100, radius: 20 }), circleCurve({ x: 200, y: 100, radius: 20 }, { x: 1, y: 1, radius: 20 }, true));
});

test('full replay topology grid keeps circles, labels and rendered ticket lines clear at every viewport', () => {
  const pageSizes = [[1100, 680], [1280, 680], [1440, 800], [1920, 950], [2560, 1300]];
  const workingCounts = [0, 1, 3, 6], idleCounts = [0, 3, 12];
  const segmentDistance = (p, q, node) => {
    const dx = q[0] - p[0], dy = q[1] - p[1];
    const t = Math.max(0, Math.min(1, ((node.x - p[0]) * dx + (node.y - p[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(node.x - p[0] - t * dx, node.y - p[1] - t * dy);
  };
  const segmentHitsBox = (a, b, box) => {
    const inside = p => p[0] >= box.x && p[0] <= box.x + box.width && p[1] >= box.y && p[1] <= box.y + box.height;
    if (inside(a) || inside(b)) return true;
    const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0]);
    const minY = Math.min(a[1], b[1]), maxY = Math.max(a[1], b[1]);
    return minX <= box.x + box.width && maxX >= box.x && minY <= box.y + box.height && maxY >= box.y;
  };
  for (const [pageWidth, pageHeight] of pageSizes) {
    const width = pageWidth - 368, height = pageHeight - 225;
    for (let openCount = 0; openCount <= 4; openCount += 1) for (let agentCount = 1; agentCount <= 6; agentCount += 1) {
      for (const workingCount of workingCounts) for (const idleCount of idleCounts) {
        const tickets = Array.from({ length: openCount }, (_, i) => ({
          id: `tkt_grid_${pageWidth}_${openCount}_${agentCount}_${i}`, workspace: `project-${i}`,
          request: `Work item ${i}`, state: i % 2 ? 'blocked' : 'open',
          hops: Array.from({ length: agentCount }, (_, j) => ({
            agent: `agent_${i}_${j}`, stage: ['route', 'build', 'test', 'decide'][j % 4], started: now + j,
          })),
        }));
        const finished = {
          id: `tkt_finished_${pageWidth}_${openCount}_${agentCount}`, workspace: 'finished', request: 'Finished',
          state: 'done', hops: Array.from({ length: 3 }, (_, i) => ({ agent: `finished_${i}`, stage: 'build', started: now - 100 + i })),
        };
        const shownTickets = [...tickets, finished];
        const ticketSeats = shownTickets.flatMap(ticket => ticket.hops.map((hop, i) => ({
          id: `seat:${ticket.id}:${hop.agent}`, name: hop.agent, ticket: ticket.id, workspace: ticket.workspace,
          stage: hop.stage, column: 'build', seat: true, working: ticket.state !== 'done' && i === ticket.hops.length - 1,
          state: ticket.state === 'done' ? 'done' : 'working',
        })));
        const working = Array.from({ length: workingCount }, (_, i) => ({
          id: `working_${i}`, name: `working_${i}`, working: true, state: 'working', column: 'support',
        }));
        const idle = Array.from({ length: idleCount }, (_, i) => ({
          id: `idle_${i}`, name: `idle_${i}`, working: false, state: 'idle', column: 'support',
        }));
        const links = tickets.flatMap(ticket => [
          { key: `${ticket.id}:jay`, kind: 'ticket', ticket: ticket.id, from: HUMAN, to: ticket.hops[0].agent },
          ...ticket.hops.slice(1).map((hop, i) => ({
            key: `${ticket.id}:${i}`, kind: 'ticket', ticket: ticket.id, from: ticket.hops[i].agent, to: hop.agent,
          })),
          ...(ticket.hops.length > 1 ? [{
            key: `${ticket.id}:back`, kind: 'ticket', ticket: ticket.id,
            from: ticket.hops[1].agent, to: ticket.hops[0].agent, sentBack: true,
          }] : []),
          ...(ticket.hops.length > 1 ? [{
            key: `${ticket.id}:msg`, kind: 'message', ticket: ticket.id,
            from: ticket.hops[0].agent, to: ticket.hops[1].agent,
          }] : []),
        ]);
        const L = circleLayout([...ticketSeats, ...working, ...idle], shownTickets, links, { minWidth: width, minHeight: height });
        const maxAgents = openCount ? Math.max(3, agentCount) : 3;
        const expectedRadius = Math.min(52, Math.max(34, Math.round(42 + (width - 901) * 10 / 651)));
        const expectedColumns = Math.max(5, Math.min(maxAgents + 1, Math.floor(width / (expectedRadius * 2 + 30))));
        assert.equal(L.width, width, `${pageWidth}px: map width fits`);
        assert.equal(L.columns, expectedColumns,
          `${pageWidth}px: shared, even columns (open=${openCount}, agents=${agentCount}, radius=${expectedRadius}, got=${L.columns}, expected=${expectedColumns})`);
        assert.equal(L.circleR, expectedRadius, `${pageWidth}px: fixed size follows width`);
        assert.equal(L.nodes.every(node => node.radius === expectedRadius), true, 'Jay and all agents share circle size');
        assert.equal(L.nodes.filter(node => node.human).length, 1, 'Jay appears once');
        for (const branch of L.branches) {
          const ticketNodes = L.nodes.filter(node => node.branch === String(branch.ticket.id));
          const countForTicket = branch.ticket.hops.length;
          assert.equal(ticketNodes.length, countForTicket);
          assert.equal(L.labels.filter(box => box.kind === 'ticket-title' && box.ticket === branch.ticket.id).length, 1);
          for (const node of ticketNodes) {
            const fold = Math.floor(node.ticketOrder / L.seatsPerRow), slot = node.ticketOrder % L.seatsPerRow;
            assert.equal(node.x, L.seatStep * (slot + 1.5), `${pageWidth}px: columns line ticket agents up`);
            assert.equal(node.y, branch.y + fold * L.rowStep, `${pageWidth}px: overflow folds to row below`);
          }
        }
        for (const node of L.nodes) assert.ok(node.x - expectedRadius - 13 >= 0 && node.x + expectedRadius + 13 <= width,
          `${pageWidth}px: ${node.id} ring fits horizontally`);
        for (let i = 0; i < L.nodes.length; i += 1) for (let j = i + 1; j < L.nodes.length; j += 1) {
          const a = L.nodes[i], b = L.nodes[j];
          assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * expectedRadius + 26,
            `${pageWidth}px: ${a.id} and ${b.id} rings do not touch`);
        }
        for (const box of L.labels) assert.ok(box.x >= 0 && box.x + box.width <= width, `${pageWidth}px: ${box.kind} stays in map`);
        for (let i = 0; i < L.labels.length; i += 1) for (let j = i + 1; j < L.labels.length; j += 1) {
          const a = L.labels[i], b = L.labels[j];
          assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
            `${pageWidth}px: ${a.kind} and ${b.kind} labels do not overlap`);
        }
        for (const box of L.labels) for (const node of L.nodes) {
          if (box.id === node.id) continue;
          const dx = Math.max(box.x - node.x, 0, node.x - box.x - box.width);
          const dy = Math.max(box.y - node.y, 0, node.y - box.y - box.height);
          assert.ok(dx * dx + dy * dy >= (expectedRadius + 13) ** 2, `${pageWidth}px: ${box.kind} clears ${node.id} ring`);
        }
        const active = L.branches.filter(branch => branch.inUse), complete = L.branches.filter(branch => !branch.inUse);
        const activeNodes = L.nodes.filter(node => node.branch && active.some(branch => String(branch.ticket.id) === node.branch));
        const finishedNodes = L.nodes.filter(node => node.branch && complete.some(branch => String(branch.ticket.id) === node.branch));
        const workingNodes = L.nodes.filter(node => working.some(agent => agent.id === node.id));
        const idleNodes = L.nodes.filter(node => idle.some(agent => agent.id === node.id));
        if (activeNodes.length && workingNodes.length) assert.ok(Math.max(...activeNodes.map(node => node.y)) < Math.min(...workingNodes.map(node => node.y)));
        if (workingNodes.length && finishedNodes.length) assert.ok(Math.max(...workingNodes.map(node => node.y)) < Math.min(...finishedNodes.map(node => node.y)));
        if (finishedNodes.length && idleNodes.length) assert.ok(Math.max(...finishedNodes.map(node => node.y)) < Math.min(...idleNodes.map(node => node.y)));
        if ((pageWidth === 1280 && openCount <= 2 || pageWidth === 1920 && openCount <= 3) && agentCount <= 4) {
          for (const node of activeNodes) assert.ok(node.y + expectedRadius + 42 <= height, `${pageWidth}px: active ticket name and state fit`);
          for (const branch of active) assert.ok(branch.top + 24 <= height, `${pageWidth}px: ticket heading fits`);
        }
        for (const path of [...L.branchPaths, ...L.linkPaths]) for (let i = 1; i < path.points.length; i += 1) {
          const a = path.points[i - 1], b = path.points[i];
          for (const box of L.labels) assert.equal(segmentHitsBox(a, b, box), false,
            `${pageWidth}px: ${path.key || path.ticket} line avoids ${box.kind}: ${JSON.stringify({ a, b, box })}`);
          for (const node of L.nodes) assert.ok(segmentDistance(a, b, node) >= expectedRadius + 13 - 0.01,
            `${pageWidth}px: line avoids ${node.id} ring`);
        }
      }
    }
  }
  const phone = circleLayout([], [], [], { minWidth: 390, minHeight: 600 });
  assert.equal(phone.phone, true);
  assert.equal(phone.width, 390);
  assert.ok(phone.nodes.find(node => node.human).y < 390, 'Jay is visible on phone');
  const phoneTicket = { id: 'phone_ticket', state: 'open', hops: [{ agent: 'phone_a' }, { agent: 'phone_b' }] };
  const phoneSeats = phoneTicket.hops.map(hop => ({ id: `seat:${phoneTicket.id}:${hop.agent}`, name: hop.agent, ticket: phoneTicket.id, seat: true }));
  const phoneLayout = circleLayout(phoneSeats, [phoneTicket], [], { minWidth: 390, minHeight: 600 });
  const phoneRow = phoneLayout.nodes.filter(node => node.branch === phoneTicket.id);
  assert.ok(phoneRow.every(node => node.x === 195));
  assert.ok(phoneLayout.nodes.find(node => node.human).y < phoneRow[0].y);
  assert.ok(phoneLayout.labels.every(box => box.x >= 0 && box.x + box.width <= 390));
});

test('ticket participants are not duplicated and working agents use a row after active tickets', () => {
  const ticket = { id: 'tkt_working_layout', state: 'open', hops: [{ agent: 'on_ticket' }] };
  const seat = { id: `seat:${ticket.id}:on_ticket`, name: 'on_ticket', ticket: ticket.id, seat: true, working: true };
  const named = { id: 'on_ticket', name: 'on_ticket', working: true };
  const free = { id: 'free', name: 'free', working: true };
  const L = circleLayout([seat, named, free], [ticket], [], { minWidth: 912, minHeight: 455 });
  assert.equal(L.nodes.filter(node => node.name === 'on_ticket').length, 1);
  assert.ok(L.nodes.find(node => node.id === 'free').y > L.nodes.find(node => node.id === seat.id).y);
});

test('topology ticket and safe message paths are computed in the layout for the drawing', () => {
  const ticket = {
    id: 'tkt_line_rows', state: 'open', hops: ['one', 'two', 'three', 'four'].map((agent, i) => ({
      agent, stage: ['route', 'build', 'test', 'decide'][i], started: now + i,
    })),
  };
  const seats = ticket.hops.map(hop => ({
    id: `seat:${ticket.id}:${hop.agent}`, name: hop.agent, ticket: ticket.id, seat: true,
  }));
  const links = [
    { key: 'jay-first', kind: 'ticket', ticket: ticket.id, from: HUMAN, to: 'one' },
    { key: 'first-second', kind: 'ticket', ticket: ticket.id, from: 'one', to: 'two' },
    { key: 'sent-back', kind: 'ticket', ticket: ticket.id, from: 'two', to: 'one', sentBack: true },
    { key: 'safe-message', kind: 'message', ticket: ticket.id, from: 'one', to: 'two' },
    { key: 'unsafe-message', kind: 'message', from: 'one', to: 'four' },
  ];
  const L = circleLayout(seats, [ticket], links, { minWidth: 912, minHeight: 455 });
  const first = L.nodes.find(node => node.name === 'one'), second = L.nodes.find(node => node.name === 'two');
  const jayPath = L.branchPaths.find(path => path.ticket === ticket.id && path.target === first.id);
  const laterJayPath = L.branchPaths.find(path => path.ticket === ticket.id && path.target === second.id);
  assert.deepEqual(jayPath.points[0], [L.centerX + L.circleR + 14, L.centerY]);
  assert.deepEqual(jayPath.points.at(-1), [first.x - L.circleR - 14, first.y]);
  assert.ok(laterJayPath.points.length > jayPath.points.length, 'Jay handoff to a later agent is an upper arc');
  assert.deepEqual(laterJayPath.points.at(-1), [second.x, second.y - L.circleR - 14]);
  const straight = L.linkPaths.find(path => path.key === 'first-second');
  assert.deepEqual(straight.points, [[first.x + L.circleR + 14, first.y], [second.x - L.circleR - 14, second.y]]);
  const back = L.linkPaths.find(path => path.key === 'sent-back');
  assert.ok(back.points.length > 2 && back.points.some(point => point[1] < first.y - L.circleR), 'sent-back uses an upper arc');
  assert.ok(L.linkPaths.some(path => path.key === 'safe-message'));
  assert.equal(L.linkPaths.some(path => path.key === 'unsafe-message'), false, 'unsafe messages are left for Activity');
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
test('constellationLayout places nodes cleanly across stages, preserves direct messages, and pools dense idle fleets', () => {
  const list = stations(data, now);
  const bySeat = new Map(list.filter(s => s.seat).map(s => [`${s.ticket}:${s.name}`, s.id]));
  const allLinks = lines(moves(data).map(m => (m.kind === 'ticket' ? {
    ...m,
    from: bySeat.get(`${m.ticket}:${m.from}`) || (m.from === HUMAN || list.some(s => s.id === m.from) ? m.from : HUMAN),
    to: bySeat.get(`${m.ticket}:${m.to}`) || m.to,
  } : m)), now);
  const L = constellationLayout(list, data.tickets, allLinks, { minWidth: 912, minHeight: 460 });
  assert.ok(L.nodes.some(n => n.id === HUMAN && n.human));
  // Every named agent appears once (no cloning across ticket rows).
  assert.equal(L.nodes.filter(n => n.id === 'opencode-pm').length, 1);
  // Inter-agent messages and ticket flows are both routed.
  assert.ok(L.edges.some(e => e.kind === 'message' && e.from === 'opencode' && e.to === 'anvil'));
  assert.ok(L.edges.some(e => e.kind === 'message' && e.from === 'po-agent' && e.to === HUMAN));
  assert.ok(L.edges.some(e => e.kind === 'ticket' && e.sentBack));
  // No two placed node cards overlap.
  for (let i = 0; i < L.nodes.length; i += 1) for (let j = i + 1; j < L.nodes.length; j += 1) {
    const a = L.nodes[i], b = L.nodes[j];
    const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    assert.equal(overlap, false, `${a.id} overlaps ${b.id}`);
  }

  // Known filtered-out agents are not resurrected as external Origin nodes.
  const knownAgents = new Set(list.map(s => s.id));
  const emptyFiltered = constellationLayout([], [], allLinks, { minWidth: 912, minHeight: 460, knownAgents });
  assert.deepEqual(emptyFiltered.nodes.map(n => n.id), [HUMAN]);
  assert.equal(emptyFiltered.edges.length, 0);

  // Dense >16 station fleets pool unconnected idle agents neatly below the flow.
  const idleFleet = Array.from({ length: 30 }, (_, i) => ({
    id: `idle-${i}`, name: `idle-${i}`, column: 'support', state: 'idle', working: false,
  }));
  const dense = constellationLayout([...list, ...idleFleet], data.tickets, allLinks, { minWidth: 912, minHeight: 460 });
  assert.ok(dense.poolTop !== null && dense.poolCount >= 25);
  assert.ok(dense.nodes.filter(n => n.pooled).every(n => n.y >= dense.poolTop));

  // Phone layout stacks vertically within viewport width.
  const phone = constellationLayout(list, data.tickets, allLinks, { minWidth: 390, minHeight: 600 });
  assert.equal(phone.phone, true);
  assert.equal(phone.width, 390);
});

test('pipelineModel tracks ticket steps, send-back hops, unattached working agents, and direct messages', () => {
  const list = stations(data, now);
  const allLinks = lines(moves(data), now);
  const P = pipelineModel(list, data.tickets, allLinks, allLinks, now);
  assert.ok(P.tracks.length >= 5);
  // Blocked tickets appear first.
  assert.equal(P.tracks[0].state, 'blocked');
  const flow = P.tracks.find(t => t.id === 'tkt_sample_flow');
  assert.ok(flow);
  assert.equal(flow.steps.some(s => s.sentBack && s.rawId === 'fe'), true);
  assert.ok(P.directMessages.some(m => m.from === 'opencode' && m.to === 'anvil'));
});

test('constellation width stays within every required viewport while surplus stations extend downward', () => {
  const base = stations(data, now);
  const links = lines(moves(data), now);
  for (const width of [390, 1100, 1280, 1920, 2560]) {
    const L = constellationLayout(base, data.tickets, links, { minWidth: width, minHeight: 455 });
    assert.equal(L.width, width, `${width}px topology has no horizontal overflow`);
    assert.ok(L.nodes.every(node => node.x >= 0 && node.x + node.w <= width), `${width}px cards fit their viewport`);
    assert.equal(L.phone, width === 390);
  }
  const crowded = [...base, ...Array.from({ length: 36 }, (_, i) => ({
    id: `idle-extra-${i}`, name: `idle-extra-${i}`, column: 'support', state: 'idle', working: false,
  }))];
  const tall = constellationLayout(crowded, data.tickets, links, { minWidth: 1280, minHeight: 455 });
  assert.ok(tall.height > 455, 'surplus rows extend the scrollable canvas instead of shrinking text');
});
