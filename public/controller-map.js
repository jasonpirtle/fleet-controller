// Fleet data in, map out. Pure functions only: no page, no network, no clock of their own.
const STUCK_MS = 10 * 60_000;
const DAY_MS = 24 * 3600_000;
const LINE_MS = 6 * 3600_000;
export const HUMAN = 'human-supervisor';
export const HUMAN_NAME = 'Jay';
export const ROLE_JOBS = {
  pm: 'product manager',
  po: 'product owner',
  pt: 'product tester',
  pe: 'product engineer',
  be: 'backend engineer',
  fe: 'frontend engineer',
  sr: 'senior engineer',
  de: 'data engineer',
  devops: 'devops engineer',
  qa: 'QA tester',
  chief: 'chief architect',
  architect: 'architect',
  ops: 'runtime operator',
  triage: 'triage operator',
  router: 'message router',
  refactor: 'refactor engineer',
  sentinel: 'system warden',
  stack: 'stack economist',
  comms: 'comms specialist',
  cp: 'co-pilot',
  pd: 'product devops',
  github: 'GitHub specialist',
  sup: 'human supervisor',
  top1: 'top reviewer',
  top2: 'top reviewer',
  solver: 'autonomous solver',
  analysis: 'research analyst',
  adapter: 'adapter engineer',
  synth: 'synthesizer',
  pair: 'pair programmer',
  fastfix: 'fast-fix coder',
  kb: 'librarian',
  ux: 'UX specialist',
  ctx: 'context keeper',
  accessibility: 'accessibility reviewer',
  automation: 'automation engineer',
  'code-reviewer': 'code reviewer',
  'content-writer': 'content writer',
  'data-analyst': 'data analyst',
  'data-engineer': 'data engineer',
  database: 'database engineer',
  debugger: 'debugger',
  designer: 'designer',
  fullstack: 'full-stack developer',
  integrations: 'integrations engineer',
  'ml-engineer': 'ML engineer',
  mobile: 'mobile developer',
  performance: 'performance engineer',
  refactorer: 'refactoring engineer',
  'release-manager': 'release manager',
  researcher: 'researcher',
  'security-reviewer': 'security reviewer',
  'tech-writer': 'technical writer',
};
export function jobOf(role) {
  if (typeof role !== 'string') return null;
  const clean = role.trim();
  if (!clean) return null;
  return ROLE_JOBS[clean] || ROLE_JOBS[clean.toLowerCase()] || clean;
}
const RULES_START = 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):';
const FROM_HEADER = /^From:\s*([A-Za-z0-9][\w.-]{0,63})(?:\s*\||\s*$)/;
const UNCLOSED_RULES_NOTE = 'Message not shown (unclosed rules header).';
const ADMISSION_LINE = /^\[fleet-admission:[^\]]+\]$/;
const AGENT_NAME = /^[A-Za-z0-9][\w.-]{0,63}$/;

/** Columns, left to right in the order work travels. A role not listed here sits in Support. */
export const COLUMNS = [
  { id: 'plan', name: 'Plan', roles: ['pm', 'chief', 'architect'] },
  { id: 'build', name: 'Build', roles: ['be', 'fe', 'pe', 'sr', 'de', 'devops'] },
  { id: 'test', name: 'Test', roles: ['pt', 'qa'] },
  { id: 'accept', name: 'Accept', roles: ['po'] },
  { id: 'support', name: 'Support', roles: [] },
];
const columnOf = role => (COLUMNS.find(c => c.roles.includes(role)) || COLUMNS.at(-1)).id;
const ms = t => (typeof t === 'number' ? t : Date.parse(t) || 0);
const firstLine = text => String(text ?? '').trim().split('\n')[0].slice(0, 120);

export function ago(at, now) {
  if (!at) return 'no activity yet';
  const s = Math.max(0, Math.round((now - ms(at)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
export const compact = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n ?? 0));

/** A role counts only when fleet-api says so: a missing flag is not "enabled". */
const isOn = r => r.enabled === true;

/** The role that places an agent: its first enabled role with a column of its own, else its first role. Fully benched, it keeps its place. */
export function mainRole(agent) {
  const all = (agent?.roles || []).filter(r => typeof r?.role === 'string' && r.role.trim());
  const enabled = all.filter(isOn);
  const on = (enabled.length ? enabled : all).map(r => r.role.trim());
  return on.find(r => columnOf(r) !== 'support') || on[0] || null;
}

export const HEALTH = {
  working: 'Working', stuck: 'Stuck?', idle: 'Idle', blocked: 'Blocked', failed: 'Failed', down: 'Lane down', benched: 'Benched',
};
export const isTrouble = state => ['stuck', 'blocked', 'failed', 'down'].includes(state);

/** Every agent with its health. `context` rows are the agents' own inboxes and any workspace ones. */
export function stations({ agents = [], context = [], usage = [], drivers = [], tickets = [] }, now) {
  const today = new Map(usage.map(u => [u.agent, u.today?.new ?? 0]));
  const failed = new Set(drivers.flatMap(d => d.sessions || []).filter(s => s.state === 'error').map(s => s.agent));
  const blockedOn = new Map(tickets.filter(t => t.state === 'blocked').map(t => [t.hops?.at(-1)?.agent, t]));
  return agents.filter(a => a.agent !== HUMAN).map(a => {
    const rows = context.filter(c => c.agent === a.agent);
    const row = rows.find(c => !c.idle) || rows.sort((x, y) => ms(y.last_at) - ms(x.last_at))[0] || null;
    const role = mainRole(a);
    const job = jobOf(role);
    const lastAt = row?.last_at ? ms(row.last_at) : 0;
    const benched = Boolean(role) && !(a.roles || []).some(isOn);
    const state = a.lane_up === false ? 'down'
      : failed.has(a.agent) ? 'failed'
      : blockedOn.has(a.agent) ? 'blocked'
      : row && !row.idle ? (lastAt && now - lastAt > STUCK_MS ? 'stuck' : 'working')
      : benched ? 'benched' : 'idle';
    // `state` is the worst thing true of an agent. An agent can be on a turn and blocked at once, so those are also kept apart.
    const working = !['down', 'failed'].includes(state) && !!row && !row.idle, blocked = state === 'blocked';
    return {
      id: a.agent, name: a.agent, role, job, on: !benched, hasRole: Boolean(role), column: columnOf(role), state, working, blocked,
      model: a.model || 'unknown model', lane: row?.lane || a.lane || '', avatar: a.avatar || null,
      session: row?.session_id || null, tokens: row?.tokens ?? 0, limit: row?.limit || 150_000,
      today: today.get(a.agent) ?? null, lastAt, ticket: blockedOn.get(a.agent)?.id || row?.last_ticket || null,
    };
  });
}

/** Every hand-off, newest first: ticket stages (solid) and agent messages (dashed). */
export function moves({ tickets = [], handshakes = [] }) {
  const out = [];
  for (const t of tickets) {
    let from = t.from || HUMAN;
    for (const [i, hop] of (t.hops || []).entries()) {
      if (hop.agent !== from) {
        out.push({ id: `${t.id}:${i}`, kind: 'ticket', from, to: hop.agent, at: ms(hop.started), text: firstLine(t.request), stage: hop.stage, ticket: t.id, state: t.state });
      }
      from = hop.agent;
    }
  }
  for (const m of handshakes) {
    if (!m.sender || m.sender === m.recipient) continue;
    out.push({ id: `${m.msg_id}:${m.recipient}`, kind: 'message', from: m.sender, to: m.recipient, at: ms(m.created_at), text: firstLine(m.topic) || 'message', stage: (m.needs || []).join(', '), ticket: null, state: m.state });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** One line per direction and kind, carrying its newest move. After six hours a line leaves the map; the hand-off log still has it. */
export function lines(list, now) {
  const by = new Map();
  for (const m of list) {
    if (now - m.at > LINE_MS) continue;
    const key = `${m.from}>${m.to}>${m.kind}`;
    const hit = by.get(key);
    if (hit) hit.count += 1; else by.set(key, { key, ...m, count: 1 });
  }
  return [...by.values()].map(l => ({ ...l, strength: Math.max(0.28, 1 - (now - l.at) / LINE_MS) }));
}

const trimBlank = list => {
  let i = 0, j = list.length;
  while (i < j && !list[i].trim()) i += 1;
  while (j > i && !list[j - 1].trim()) j -= 1;
  return list.slice(i, j);
};

function stripRules(list) {
  const lines = trimBlank(list);
  if (!lines.length || !lines[0].startsWith(RULES_START)) return lines;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  const from = lines.findIndex((l, i) => i > 0 && FROM_HEADER.test(l));
  if (end !== -1 && (from === -1 || end < from)) return trimBlank(lines.slice(end + 1));
  if (from !== -1) return trimBlank(lines.slice(from));
  // Rules text and message text cannot be separated without a delimiter or From: header.
  return [UNCLOSED_RULES_NOTE];
}

const safeAgent = (name, roster) => {
  if (!name || !AGENT_NAME.test(name) || name === 'fleet-api' || name === HUMAN) return null;
  return roster ? (roster.has(name) ? name : null) : name;
};

/** Parse one `human-supervisor` inbox item. Returns null when the item is only closed rules text. */
export function parseInboxItem(item, roster = null) {
  const raw = String(item?.payload?.text ?? '').replace(/\r\n/g, '\n');
  const visible = raw.split('\n').filter(l => !ADMISSION_LINE.test(l.trim()));
  let lines = stripRules(visible);
  if (!lines.length) return null;

  let rawSender = null;
  let headerTopic = null;
  let fromLine = null;
  const fromMatch = /^From:\s*(.+)$/.exec(lines[0]);
  if (fromMatch) {
    fromLine = lines[0];
    const parts = fromMatch[1].split('|').map(s => s.trim());
    rawSender = parts[0] || null;
    for (const part of parts.slice(1)) {
      const tm = /^Topic:\s*(.+)$/i.exec(part);
      if (tm) { headerTopic = tm[1].trim(); break; }
    }
    lines = stripRules(lines.slice(1));
  }
  if (!lines.length && !rawSender) return null;

  const body = trimBlank(fromLine ? [fromLine, ...lines] : lines).join('\n');
  const rest = lines.join('\n');
  const firstReal = (lines.find(l => l.trim()) || '').trim().slice(0, 120) || (rawSender ? `(empty message from ${rawSender})` : '');
  const isAlert = rawSender === 'fleet-api';
  const recipMatch = isAlert ? /^- intended recipient:\s*([^\s(]+)(?:\s*\(|$)/m.exec(rest) : null;
  const topicMatch = isAlert ? /^- original sender:\s*[^;\n]+;\s*topic:\s*(.+)$/m.exec(rest) : null;
  const aboutAgent = isAlert ? safeAgent(recipMatch?.[1]?.trim(), roster) : null;
  const replyTo = isAlert ? null : safeAgent(rawSender, roster);
  const explicitTopic = (isAlert ? topicMatch?.[1]?.trim() : null) || headerTopic || null;

  return {
    id: item.id,
    sessionId: item.sessionID || null,
    sender: rawSender,
    replyTo,
    isAlert,
    aboutAgent,
    topic: explicitTopic ? explicitTopic.slice(0, 120) : null,
    firstLine: firstReal,
    body,
    at: ms(item?.time?.created ?? item?.created_at ?? 0),
  };
}

/** What is waiting for a person, most urgent first. */
export function needs({ permissions = [], tickets = [], handshakes = [], inbox = [], agents, inboxSessionId = null }) {
  const roster = Array.isArray(agents) ? new Set(agents.filter(a => a.agent !== HUMAN).map(a => a.agent)) : null;
  const parsedInbox = inbox.map(it => parseInboxItem(it, roster)).filter(Boolean);
  const matched = new Set();
  const handshakeFor = new Map();
  for (const p of parsedInbox) {
    const hit = handshakes.find(m => (m.item_id && m.item_id === p.id) || (m.msg_id && m.msg_id === p.id));
    if (hit) { matched.add(hit.msg_id); handshakeFor.set(p.id, hit.msg_id); }
  }
  return [
    ...permissions.map(p => ({ id: p.id, key: `approval:${p.id}`, kind: 'Approval', agent: null, text: p.title || p.id, action: 'Review' })),
    ...tickets.filter(t => t.state === 'blocked').map(t => ({ id: t.id, key: `blocked:${t.id}`, kind: 'Blocked', agent: t.hops?.at(-1)?.agent || null, text: firstLine(t.error || t.request), action: 'Unblock' })),
    ...parsedInbox.map(p => ({
      id: p.id, key: `inbox:${p.id}`, kind: p.isAlert ? 'Alert' : 'Inbox',
      agent: p.replyTo, sender: p.sender, aboutAgent: p.aboutAgent,
      text: p.firstLine, body: p.body, topic: p.topic, at: p.at,
      sessionId: p.sessionId || inboxSessionId, handshakeId: handshakeFor.get(p.id) || null,
      action: p.replyTo ? 'Answer' : 'Done',
    })),
    ...handshakes.filter(m => m.recipient === HUMAN && !['acked', 'dead'].includes(m.state) && !matched.has(m.msg_id)).map(m => ({ id: m.msg_id, key: `question:${m.msg_id}`, kind: 'Question', agent: m.sender, text: firstLine(m.topic), at: ms(m.created_at), action: 'Answer' })),
    ...handshakes.filter(m => m.state === 'dead').map(m => ({ id: m.msg_id, key: `dead:${m.msg_id}`, kind: 'Undelivered', agent: m.recipient, text: firstLine(m.topic), at: ms(m.created_at), action: 'Follow up' })),
  ];
}

/** Agents worth showing by default: active in the last day, in trouble, or on a line. */
export function active(list, links, now) {
  const seen = new Set(links.flatMap(l => [l.from, l.to]));
  return list.filter(s => seen.has(s.id) || s.state === 'working' || isTrouble(s.state) || (s.lastAt && now - s.lastAt < DAY_MS));
}

export const SIZE = { width: 1060, w: 174, h: 72, top: 40, row: 102 };
/** Fixed places for a set of stations. The person sits above Plan, where requests start. */
export function layout(list, { person = true, minHeight = 0 } = {}) {
  const cols = COLUMNS.map(c => ({ ...c, items: list.filter(s => s.column === c.id) }));
  if (person) cols[0].items = [{ id: HUMAN, name: HUMAN_NAME, role: null, job: null, column: 'plan', state: 'you' }, ...cols[0].items];
  const used = cols.filter(c => c.items.length);
  const most = Math.max(3, ...used.map(c => c.items.length));
  const height = Math.max(SIZE.top + most * SIZE.row, Math.round(minHeight));
  const step = SIZE.width / Math.max(1, used.length);
  const nodes = [];
  used.forEach((c, i) => {
    c.x = step * (i + 0.5);
    const free = (height - SIZE.top) / c.items.length;
    c.items.forEach((s, j) => nodes.push({ ...s, x: c.x, y: SIZE.top + free * (j + 0.5) }));
  });
  return { nodes, columns: used.map(({ id, name, x }) => ({ id, name, x })), width: SIZE.width, height };
}

/** How much of a curve runs through stations it does not belong to (their edges included). */
function crossings(a, b, cx, cy, { others, height, taken }) {
  // Two lines bent through the same point would lie on top of each other.
  let hits = taken.some(c => Math.hypot(c.x - cx, c.y - cy) < 45) ? 12 : 0;
  for (let t = 0.04; t < 1; t += 0.04) {
    const x = (1 - t) ** 2 * a.x + 2 * t * (1 - t) * cx + t * t * b.x, y = (1 - t) ** 2 * a.y + 2 * t * (1 - t) * cy + t * t * b.y;
    if (y < 34 || y > height - 12 || x < 12 || x > SIZE.width - 12) hits += 3; // over the column names, or off the map
    for (const o of others) if (Math.abs(x - o.x) < SIZE.w / 2 + 6 && Math.abs(y - o.y) < SIZE.h / 2 + 6) hits += 1;
  }
  return hits;
}

/** A curved path between two stations, rim to rim, bowed to miss `others`, the map's edges and the bends in `taken`. */
export function curve(a, b, kind = 'ticket', { others = [], height = Infinity, taken = [] } = {}) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
  const bow = Math.min(90, d * 0.16) * (kind === 'message' ? 1.7 : 1) + 8;
  const tries = [1, 1.8, -1, -1.8, 0.3, 2.8, -2.8, 4, -4].map(k => {
    const x = (a.x + b.x) / 2 + (dy / d) * bow * k, y = (a.y + b.y) / 2 - (dx / d) * bow * k;
    return { x, y, hits: crossings(a, b, x, y, { others, height, taken }) };
  });
  const { x: cx, y: cy } = tries.reduce((best, c) => (c.hits < best.hits ? c : best));
  taken.push({ x: cx, y: cy });
  const rim = (p, gap) => { const vx = cx - p.x, vy = cy - p.y, v = Math.hypot(vx, vy) || 1; const edge = Math.min(SIZE.w / 2 / Math.abs(vx / v || 1e-9), SIZE.h / 2 / Math.abs(vy / v || 1e-9)) + gap; return [p.x + vx / v * edge, p.y + vy / v * edge]; };
  const [x1, y1] = rim(a, 2), [x2, y2] = rim(b, 4);
  const n = v => Math.round(v * 10) / 10;
  return { d: `M${n(x1)} ${n(y1)}Q${n(cx)} ${n(cy)} ${n(x2)} ${n(y2)}` };
}
