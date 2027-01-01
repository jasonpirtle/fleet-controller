import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMM_COLORS, HUMAN, HUMAN_NAME, SIZE, STAGE_COLORS, active, circleCurve, circleLayout, curve, jobOf, layout, lines, mainRole, moves, needs, parseInboxItem, stations, ticketSeats } from '../public/controller-map.js';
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
    assert.ok(L.labels.some(box => box.kind === 'ticket-number' && box.ticket === 'tkt_circle_0'));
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

test('responsive topology fits ticket lanes and keeps active agents above idle groups', () => {
  const pageSizes = [[1100, 680], [1280, 680], [1440, 800], [1920, 950], [2560, 1300]];
  for (const [pageWidth, pageHeight] of pageSizes) {
    const width = pageWidth - 368, height = pageHeight - 225;
    for (const count of [1, 2, 3, 4, 6]) for (const seatsPerTicket of [1, 2, 3, 4, 5]) for (const idleCount of [0, 3, 12]) {
      const tickets = Array.from({ length: count }, (_, i) => ({
        id: `tkt_grid_${count}_${seatsPerTicket}_${i}`, workspace: `project-${i}`, request: `Work item ${i}`,
        stage: 'build', state: 'open', hops: Array.from({ length: seatsPerTicket }, (_, j) => ({
          agent: `agent_${i}_${j}`, started: now - (100 - i) * 1000 + j,
        })),
      }));
      const seats = tickets.flatMap(ticket => ticket.hops.map((hop, i) => ({
        id: `seat:${ticket.id}:${hop.agent}`, name: hop.agent, workspace: ticket.workspace, ticket: ticket.id,
        stage: 'build', column: 'build', seat: true, working: i === ticket.hops.length - 1, state: 'working',
      })));
      const idle = Array.from({ length: idleCount }, (_, i) => ({
        id: `idle_${i}`, name: `idle_${i}`, column: 'support', state: 'idle', working: false,
      }));
      const L = circleLayout([...seats, ...idle], tickets, [], { minWidth: width, minHeight: height });
      assert.equal(L.width, width, `${pageWidth}px: map width is the available width`);
      assert.ok(L.circleR >= 34 && L.circleR <= 60, `${pageWidth}px: radius stays in range`);
      assert.ok(L.nodes.find(n => n.human).radius >= L.circleR, `${pageWidth}px: Jay is not smaller`);
      assert.ok(L.circleR === 60 || L.nextRadiusHeight > height, `${pageWidth}px: selected radius is the largest admissible size`);
      assert.ok(L.nodes.filter(n => n.seat).every(n => n.y < L.idleY), `${pageWidth}px: active ticket seats precede idle group`);
      for (const node of L.nodes) {
        const r = (node.radius || L.circleR) + (node.working ? 11 : node.tokens != null ? 5 : 0);
        assert.ok(node.x - r >= 0 && node.x + r <= L.width, `${pageWidth}px: ${node.id} fits map width`);
      }
      for (let i = 0; i < L.nodes.length; i += 1) for (let j = i + 1; j < L.nodes.length; j += 1) {
        const a = L.nodes[i], b = L.nodes[j];
        const ar = (a.radius || L.circleR) + 13;
        const br = (b.radius || L.circleR) + 13;
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= ar + br, `${pageWidth}px: ${a.id} and ${b.id} rings do not overlap`);
      }
      for (let i = 0; i < L.labels.length; i += 1) for (let j = i + 1; j < L.labels.length; j += 1) {
        const a = L.labels[i], b = L.labels[j];
        assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
          `${pageWidth}px: ${a.kind} and ${b.kind} labels do not overlap`);
      }
      for (const box of L.labels) for (const node of L.nodes) {
        if (box.id === node.id) continue;
        const radius = (node.radius || L.circleR) + 13;
        const dx = Math.max(box.x - node.x, 0, node.x - (box.x + box.width));
        const dy = Math.max(box.y - node.y, 0, node.y - (box.y + box.height));
        assert.ok(dx * dx + dy * dy >= radius * radius, `${pageWidth}px: ${box.kind} label clears ${node.id}`);
      }
      for (const box of L.labels) {
        assert.ok(box.x >= 0 && box.x + box.width <= L.width,
          `${pageWidth}px: ${box.kind} remains inside the map`);
      }
      const crosses = (a, b, box) => a[1] === b[1]
        ? a[1] >= box.y && a[1] <= box.y + box.height && Math.max(a[0], b[0]) > box.x && Math.min(a[0], b[0]) < box.x + box.width
        : a[0] === b[0] && a[0] >= box.x && a[0] <= box.x + box.width && Math.max(a[1], b[1]) > box.y && Math.min(a[1], b[1]) < box.y + box.height;
      for (const path of L.branchPaths) {
        const targetId = path.target;
        for (let i = 1; i < path.points.length; i += 1) {
          const a = path.points[i - 1], b = path.points[i];
          for (const box of L.labels) assert.equal(crosses(a, b, box), false, `${pageWidth}px: Jay path avoids ${box.kind}`);
          for (const node of L.nodes) {
            if (node.human && i === 1) continue;
            if (node.id === targetId) continue;
            const dx = b[0] - a[0], dy = b[1] - a[1];
            const t = Math.max(0, Math.min(1, ((node.x - a[0]) * dx + (node.y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
            const distance = Math.hypot(node.x - (a[0] + t * dx), node.y - (a[1] + t * dy));
            const ring = (node.radius || L.circleR) + 13;
            assert.ok(distance >= ring, `${pageWidth}px: Jay path ${path.ticket} clears ${node.id} ring`);
          }
        }
      }
      if ((pageWidth === 1280 && count <= 2 || pageWidth === 1920 && count <= 4) && seatsPerTicket === 4) {
        const activeIds = new Set(tickets.flatMap(ticket => L.branches.find(branch => branch.ticket.id === ticket.id)?.ids || []));
        for (const node of L.nodes.filter(item => activeIds.has(item.id) && !item.human)) {
          assert.ok(node.y + node.radius + 50 <= height, `${pageWidth}px: in-use ${node.id} name and status are above the fold`);
        }
        const activeTicketIds = new Set(tickets.map(ticket => ticket.id));
        for (const label of L.labels.filter(item => activeTicketIds.has(item.ticket))) {
          assert.ok(label.y + label.height <= height, `${pageWidth}px: in-use ticket label is above the fold`);
        }
      }
    }
  }
  const stableTicket = { id: 'tkt_stable_radius', state: 'open', workspace: 'stable', request: 'Stable', hops: [{ agent: 'pm', started: now }] };
  const stableAgents = Array.from({ length: 3 }, (_, i) => ({ id: `stable_${i}`, name: `stable_${i}`, column: 'build', working: i === 0 }));
  const firstSize = circleLayout(stableAgents, [stableTicket], [], { minWidth: 912, minHeight: 455 }).circleR;
  const afterWorkShift = circleLayout(stableAgents.map(agent => ({ ...agent, working: !agent.working })), [stableTicket], [], { minWidth: 912, minHeight: 455 }).circleR;
  assert.equal(afterWorkShift, firstSize, 'working-state changes alone cannot resize circles');
  const roomyOpen = {
    id: 'tkt_roomy_open', state: 'open', workspace: 'open', request: 'Open', hops: [{ agent: 'pm', started: now }],
  };
  const finished = Array.from({ length: 6 }, (_, i) => ({
    id: `tkt_finished_${i}`, state: 'done', workspace: 'finished', request: 'Finished',
    hops: Array.from({ length: 5 }, (_, j) => ({ agent: `done_${i}_${j}`, started: now - 1000 })),
  }));
  const idleRows = Array.from({ length: 12 }, (_, i) => ({ id: `idle_more_${i}`, name: `idle_more_${i}`, column: 'support', working: false }));
  const roomySeats = [...roomyOpen.hops.map(hop => ({ id: `seat:${roomyOpen.id}:${hop.agent}`, name: hop.agent, ticket: roomyOpen.id, seat: true })), ...finished.flatMap(ticket => ticket.hops.map(hop => ({ id: `seat:${ticket.id}:${hop.agent}`, name: hop.agent, ticket: ticket.id, seat: true })))];
  const baseRoomy = circleLayout(roomySeats, [roomyOpen], [], { minWidth: 1552, minHeight: 725 }).circleR;
  const withBelowFold = circleLayout([...roomySeats, ...idleRows], [roomyOpen, ...finished], [], { minWidth: 1552, minHeight: 725 }).circleR;
  assert.equal(baseRoomy, 60, 'the radius reaches the 120px maximum when active work has room');
  assert.equal(withBelowFold, baseRoomy, 'finished tickets and idle agents below the fold do not constrain radius');
});

test('working agents without tickets reserve visible height and ticket agents are not duplicated', () => {
  const pageSizes = [[1100, 680], [1280, 680], [1440, 800], [1920, 950], [2560, 1300]];
  const ticket = {
    id: 'tkt_working_layout', state: 'open', workspace: 'work', request: 'Working ticket',
    hops: [{ agent: 'on_ticket', started: now }],
  };
  for (const [pageWidth, pageHeight] of pageSizes) for (const count of [0, 1, 3, 6]) for (const ticketCount of [0, 1, 2]) {
    const tickets = Array.from({ length: ticketCount }, (_, i) => ({ ...ticket, id: `${ticket.id}_${i}` }));
    const agents = [
      ...tickets.flatMap(t => t.hops.map(hop => ({
        id: `seat:${t.id}:${hop.agent}`, name: hop.agent, ticket: t.id, seat: true, working: true,
      }))),
      ...tickets.map(t => ({ id: 'on_ticket', name: 'on_ticket', working: true, state: 'working' })),
      ...Array.from({ length: count }, (_, i) => ({
        id: `free_working_${i}`, name: `free_working_${i}`, working: true, state: 'working',
      })),
    ];
    const width = pageWidth - 368, height = pageHeight - 225;
    const L = circleLayout(agents, tickets, [], { minWidth: width, minHeight: height });
    assert.equal(L.nodes.filter(node => node.id.startsWith('free_working_')).length, count);
    assert.equal(L.nodes.filter(node => node.name === 'on_ticket').length, ticketCount,
      `${pageWidth}px: ticket participants appear only in their ticket rows`);
    assert.ok(L.circleR === 60 || L.nextRadiusHeight > height,
      'working-agent row is included in the radius search');
    if (L.inUseHeight <= height) {
      for (const node of L.nodes.filter(item => item.working)) {
        assert.ok(node.y + node.radius + 50 <= height, `${pageWidth}px: ${node.name} working label fits in view`);
      }
    }
  }
});

test('Jay handoff paths end at each ticket agent target, including later seats', () => {
  const ticket = {
    id: 'tkt_jay_targets', state: 'open', workspace: 'targets', request: 'Target path',
    hops: Array.from({ length: 4 }, (_, i) => ({ agent: `target_${i}`, started: now + i })),
  };
  const agents = ticket.hops.map(hop => ({
    id: `seat:${ticket.id}:${hop.agent}`, name: hop.agent, ticket: ticket.id, seat: true,
  }));
  const L = circleLayout(agents, [ticket], [], { minWidth: 1112, minHeight: 680 });
  assert.equal(L.branchPaths.filter(path => String(path.ticket) === ticket.id).length, 4);
  for (const [i, hop] of ticket.hops.entries()) {
    const target = L.nodes.find(node => node.name === hop.agent);
    const path = L.branchPaths.find(item => String(item.ticket) === ticket.id && item.target === target.id);
    assert.ok(path, `${hop.agent} has a rendered Jay path`);
    assert.deepEqual(path.points.at(-1), [target.x, target.y - target.radius]);
    assert.ok(path.points.some(point => point[0] === L.branches[0].laneX + 14), 'path uses the ticket gutter');
    if (i === 1 || i === 3) assert.equal(path.agent, hop.agent);
  }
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
