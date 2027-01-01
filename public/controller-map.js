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
const TICKET_SEATS = new Set(COLUMNS.flatMap(column => column.roles));

/** Ticket seats are per ticket/workspace, not named fleet agents. */
export function ticketSeats(tickets = [], agents = [], now = Date.now()) {
  const names = new Set(agents.map(a => a.agent));
  return tickets.flatMap(t => {
    const hops = t.hops || [];
    const last = hops.at(-1);
    const finishedAt = ms(t.finished_at || t.completed_at || t.closed_at || t.updated_at || last?.finished || last?.ended_at);
    if (t.state === 'cancelled' || !['open', 'blocked'].includes(t.state) && !(t.state === 'done' && finishedAt > 0 && now - finishedAt <= 30 * 60_000)) return [];
    const workspace = String(t.workspace || 'Unknown project');
    const byRole = new Map();
    hops.forEach((hop, i) => {
      if (!TICKET_SEATS.has(hop.agent) || names.has(hop.agent)) return;
      const current = t.state === 'open' && i === hops.length - 1 && hop.state === 'running';
      const baseId = `seat:${encodeURIComponent(workspace)}:${encodeURIComponent(t.id)}`;
      const id = current ? baseId : `${baseId}:${encodeURIComponent(hop.agent)}`;
      const at = ms(hop.started);
      const seat = {
        id, name: hop.agent, role: null, job: jobOf(hop.agent), column: columnOf(hop.agent),
        seat: true, workspace, stage: hop.stage || t.stage || 'unknown stage',
        model: hop.model || 'unknown model', lane: '', session: hop.session_id || null,
        ticket: String(t.id), request: firstLine(t.request), state: current ? 'working' : 'done', working: current, blocked: current && t.state === 'blocked',
        done: !current, on: true, hasRole: false, avatar: null, tokens: null, tokensKnown: false, limit: 150_000,
        today: null, lastAt: at, activityAt: at, issue: null, recentFailures: [], activeCount: current ? 1 : 0,
        queuedCount: 0, cwd: null,
        nowDoing: current ? { label: `${t.id}: ${firstLine(t.request)}`, at, cwd: null } : null,
      };
      if (!byRole.has(hop.agent) || current) byRole.set(hop.agent, seat);
    });
    return [...byRole.values()];
  });
}

export function ago(at, now) {
  if (!at) return 'no activity yet';
  const s = Math.max(0, Math.round((now - ms(at)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
export function until(at, now) {
  if (!at) return 'unknown';
  const diff = ms(at) - now;
  if (diff <= 0) return 'now';
  const s = Math.round(diff / 1000);
  if (s < 60) return 'in <1 min';
  if (s < 3600) return `in ${Math.floor(s / 60)} min`;
  if (s < 86400) {
    const hr = Math.floor(s / 3600), min = Math.floor((s % 3600) / 60);
    return min ? `in ${hr} hr ${min} min` : `in ${hr} hr`;
  }
  const d = Math.floor(s / 86400);
  return d === 1 ? 'tomorrow' : `in ${d} days`;
}
export const compact = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n ?? 0));

/** Build a plain-text, unsent draft from an agent's current error. */
export function draftFromError(s) {
  if (!s) return '';
  if (s.issue) {
    const summary = String(s.issue.text || '').trim();
    const raw = String(s.issue.raw || '').trim();
    if (raw && raw !== summary) return `${summary}\n\nDetails (${s.issue.source || 'agent'}):\n${raw}`;
    return summary;
  }
  if (s.tokensKnown !== false && s.tokens !== null && s.tokens !== undefined && s.tokens >= (s.limit || 150_000)) {
    const limit = s.limit || 150_000;
    return `Context is full (${Math.round((s.tokens / limit) * 100)}% of ${compact(limit)} tokens). Should I summarize, continue in a fresh session, or focus on one next step?`;
  }
  return '';
}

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

/** Turn raw provider, launch, or delivery error text into a short plain-English summary. */
export function humanError(raw, fallback = 'Turn failed') {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  if (/cyber_policy|content-filter/i.test(s)) return 'Blocked by OpenAI content filter (cyber_policy)';
  if (/chatgpt-limit|usage[_ ]limit|rate[_ ]limit|provider\.quota|\b429\b|quota (?:reached|exceeded)|hit (?:your |provider )?limit|out of (?:quota|credits?)/i.test(s)) {
    const reset = /(?:resets?\s+(?:at|in|on)|try again (?:at|in|after)|reset[:\s]+)\s*([^.;\n)]+)/i.exec(s);
    return reset ? `Usage limit reached (resets ${reset[1].trim()})` : 'Usage limit reached';
  }
  const prime = /reply must begin with '?(PRIME-ID:\s*[\w-]+)'?/i.exec(s);
  if (prime) return `Start-up line missing (${prime[1]})`;
  if (/start-?up line missing|no PRIME-ID to verify/i.test(s)) return 'Start-up line missing';
  if (/max[_ ]?tokens|finish(?:ed)?(?:\s+with)?\s+length|output truncated|turn cut off/i.test(s)) return 'Turn cut off (output limit reached)';
  if (/turn ended:\s*aborted|turn aborted|interrupted by user/i.test(s)) return 'Turn cut off (aborted)';
  const noOut = /no output for (\d+)s/i.exec(s);
  if (noOut) return `Turn cut off (no output for ${noOut[1]}s)`;
  const stale = /turn stale:\s*no session activity for (\d+)s/i.exec(s);
  if (stale) return `Timed out after ${Math.round(Number(stale[1]) / 60)}m with no activity`;
  const noDef = /agent '([^']+)' has no OpenCode definition in directory '([^']+)'/i.exec(s);
  if (noDef) return `No '${noDef[1]}' definition in ${noDef[2].split(/[\\/]/).pop()}`;
  const busy = /(?:gemini )?session ([\w:-]+) is busy/i.exec(s);
  if (busy) return `Target busy (${busy[1].slice(0, 26)})`;
  const ended = /turn ended:\s*failed(?:\s*[:—-]\s*(.+))?/i.exec(s);
  if (ended) return ended[1] ? `CLI turn ended: ${firstLine(ended[1])}` : 'CLI turn ended with error';
  if (/no limits in the answer/i.test(s)) return 'Claude limit probe returned no data';
  return firstLine(s);
}

/** Suggest a concrete fix action for a given failure/condition. */
export function fixHint(issueText, s) {
  const txt = String(issueText || '');
  if (!txt && !(s && s.tokens !== null && s.tokens >= (s.limit || 150_000))) return null;
  if (/content filter|rate limit|usage limit|quota/i.test(txt)) return { action: 'model', label: 'Swap model', why: 'Move off filtered or rate-limited model' };
  if (/Context full/i.test(txt) || (s && s.tokens !== null && s.tokens >= (s.limit || 150_000))) {
    return { action: 'clear', label: 'Clear context', why: 'Start a fresh session below the token limit' };
  }
  if (/alive:\s*false|process died|CLI turn ended|cut off|aborted/i.test(txt)) return { action: 'clear', label: 'Clear & fresh session', why: 'Reset session before restarting' };
  if (/PRIME-ID|Start-up line/i.test(txt)) {
    return s?.session
      ? { action: 'read', label: 'Read reply', why: 'Session output exists; inspect before re-prompting with PRIME-ID' }
      : { action: 'start', label: 'Re-prompt', why: 'Start a fresh prompt expecting the PRIME-ID line' };
  }
  if (/Timed out|Stuck/i.test(txt)) {
    return s?.session
      ? { action: 'read', label: 'Inspect conversation', why: 'Check where the turn stalled before retrying' }
      : { action: 'clear', label: 'Clear context', why: 'Start a fresh session before retrying' };
  }
  if (/No '.*' definition/i.test(txt)) return { action: 'model', label: 'Swap model / check setup', why: 'Agent definition is missing in that folder' };
  return s?.session
    ? { action: 'read', label: 'Inspect conversation', why: 'Read the latest turn before retrying or clearing context' }
    : { action: 'clear', label: 'Clear context', why: 'Start a fresh session for this agent' };
}

const GENERIC_DRIVER_AGENTS = new Set(['agy', 'gemini']);
const launchTime = l => ms(l?.finished || l?.ended_at || l?.started || l?.started_at || l?.updated || 0);
const shortDir = dir => (dir ? String(dir).split(/[\\/]/).filter(Boolean).pop() || '' : '');

/** Resolve which agent actually owns a session (inbox-<agent>, context, or launch overrides generic `agy`). */
function resolveSessionOwner(s, { contextBySid, driverBySid, launchBySid }) {
  const titleMatch = /^inbox-([A-Za-z0-9][\w.-]{0,63})$/.exec(String(s?.title || '').trim());
  if (titleMatch) return titleMatch[1];
  const drv = s?.id ? driverBySid?.get(s.id) : null;
  const drvTitleMatch = /^inbox-([A-Za-z0-9][\w.-]{0,63})$/.exec(String(drv?.title || '').trim());
  if (drvTitleMatch) return drvTitleMatch[1];
  if (s?.id && contextBySid?.has(s.id)) return contextBySid.get(s.id);
  if (s?.id && launchBySid?.has(s.id)) return launchBySid.get(s.id);
  const agent = s?.agent || null;
  if (!agent) return null;
  const isAgySession = s?.driver === 'agy' || s?.driverName === 'agy' || String(s?.id || '').startsWith('agy:');
  if (isAgySession && GENERIC_DRIVER_AGENTS.has(agent)) return null;
  return agent;
}

function limitResetFor(model, raw, limits, now) {
  const m = String(model || '').toLowerCase(), r = String(raw || '').toLowerCase();
  const prov = m.includes('openai') || r.includes('openai') || r.includes('chatgpt') ? 'openai'
    : m.includes('antigravity') || m.includes('gemini') || r.includes('antigravity') || r.includes('gemini') ? 'antigravity'
    : m.includes('anthropic') || m.includes('claude') || r.includes('claude') ? 'claude' : null;
  if (!prov) return null;
  const rows = (limits || []).filter(l => l.provider === prov && l.resets_at).sort((a, b) => (b.used_percent || 0) - (a.used_percent || 0));
  return rows[0]?.resets_at ? until(rows[0].resets_at, now) : null;
}

/** Sum numeric tokens from driver session stats when /agents/context returned null. */
function driverTokens(driverSession) {
  const t = driverSession?.tokens;
  if (!t || typeof t !== 'object') return null;
  const total = (t.input || 0) + (t.output || 0) + (t.cache || 0);
  return total > 0 ? total : null;
}

/** Every agent with its health, error reason, and live activity. */
export function stations({
  agents = [],
  context = [],
  usage = [],
  drivers = [],
  tickets = [],
  launches = [],
  limits = [],
  activeSessions = [],
  liveActivity = {},
  sessionErrors = {},
  sessionDetails = {},
  queuedCounts = {},
}, now) {
  const today = new Map(usage.map(u => [u.agent, u.today?.new ?? 0]));
  const contextBySid = new Map(context.filter(c => c.session_id).map(c => [c.session_id, c.agent]));
  const allDriverSessions = drivers.flatMap(d => (d.sessions || []).map(s => ({ ...s, driverName: d.name })));
  const driverBySid = new Map(allDriverSessions.filter(s => s.id).map(s => [s.id, s]));

  const launchesByAgent = new Map();
  const launchBySid = new Map();
  for (const l of [...launches].sort((a, b) => launchTime(b) - launchTime(a))) {
    if (!l?.agent) continue;
    if (!launchesByAgent.has(l.agent)) launchesByAgent.set(l.agent, []);
    launchesByAgent.get(l.agent).push(l);
    if (l.session_id && !launchBySid.has(l.session_id)) launchBySid.set(l.session_id, l.agent);
  }
  const ownerMaps = { contextBySid, driverBySid, launchBySid };

  const driverErrorsByOwner = new Map();
  for (const s of allDriverSessions) {
    if (s.state !== 'error' && s.alive !== false) continue;
    const owner = resolveSessionOwner(s, ownerMaps);
    if (!owner) continue;
    if (!driverErrorsByOwner.has(owner)) driverErrorsByOwner.set(owner, []);
    driverErrorsByOwner.get(owner).push(s);
  }
  const activeByAgent = new Map();
  for (const s of activeSessions) {
    const owner = resolveSessionOwner(s, ownerMaps);
    if (!owner) continue;
    if (!activeByAgent.has(owner)) activeByAgent.set(owner, []);
    activeByAgent.get(owner).push(s);
  }
  const ticketById = new Map(tickets.map(t => [t.id, t]));
  const blockedOn = new Map(tickets.filter(t => t.state === 'blocked').map(t => [t.hops?.at(-1)?.agent, t]));
  const runningTicketByAgent = new Map(tickets.filter(t => t.state === 'open' && t.hops?.at(-1)?.state === 'running').map(t => [t.hops.at(-1).agent, t]));

  const named = agents.filter(a => a.agent !== HUMAN).map(a => {
    const rows = context.filter(c => c.agent === a.agent);
    const activeRows = activeByAgent.get(a.agent) || [];
    const workingActive = activeRows.find(x => x.state === 'working') || null;
    const row = rows.find(c => !c.idle) || rows.sort((x, y) => ms(y.last_at) - ms(x.last_at))[0] || null;
    const currentSid = workingActive?.id || row?.session_id || null;
    const role = mainRole(a);
    const job = jobOf(role);
    const lastAt = row?.last_at ? ms(row.last_at) : 0;
    const activeAt = Math.max(0, ...activeRows.map(x => ms(x.time?.updated || x.time?.busy || 0)));
    const liveCandidates = [liveActivity[a.agent], currentSid ? liveActivity[currentSid] : null, row?.session_id ? liveActivity[row.session_id] : null].filter(Boolean);
    const live = liveCandidates.sort((x, y) => (y.at || 0) - (x.at || 0))[0] || null;
    const detail = (currentSid && sessionDetails[currentSid]) || (row?.session_id && sessionDetails[row.session_id]) || null;
    const liveAt = Math.max(live?.at ? ms(live.at) : 0, detail?.at ? ms(detail.at) : 0);
    const activityAt = Math.max(lastAt, activeAt, liveAt);
    const benched = Boolean(role) && !(a.roles || []).some(isOn);

    // Check latest launch & session-message errors (within last 24h)
    const agentLaunchList = launchesByAgent.get(a.agent) || [];
    const latestLaunch = agentLaunchList[0] || null;
    const launchErrList = agentLaunchList.filter(l => l.state === 'failed' || l.state === 'timeout');
    const recentLaunchErr = launchErrList[0] || null;
    const launchErrAt = recentLaunchErr ? launchTime(recentLaunchErr) : 0;
    const newerSuccess = latestLaunch && latestLaunch.state === 'done' && launchTime(latestLaunch) > launchErrAt;
    const newerSessionOrTurn = Boolean(row?.session_id && recentLaunchErr?.session_id && row.session_id !== recentLaunchErr.session_id && lastAt > launchErrAt);
    const workingSinceErr = Boolean(workingActive && ms(workingActive.time?.busy || workingActive.time?.started || workingActive.time?.created || 0) > launchErrAt)
      || Boolean(row && !row.idle && lastAt > launchErrAt);
    const detailClearedErr = Boolean(detail && !detail.error && detail.okAt > launchErrAt);
    const activeLaunchErr = recentLaunchErr && !newerSuccess && !newerSessionOrTurn && !workingSinceErr && !detailClearedErr && (now - launchErrAt < DAY_MS) ? recentLaunchErr : null;

    // Match driver errors ONLY to this agent's current session, and clear them once a newer turn succeeded.
    const ownerErrs = driverErrorsByOwner.get(a.agent) || [];
    const candidateDrvErr = ownerErrs.find(s => !s.id || !row?.session_id || s.id === row.session_id) || null;
    const drvLaunch = candidateDrvErr?.id ? agentLaunchList.find(l => l.session_id === candidateDrvErr.id && (l.state === 'failed' || l.state === 'timeout')) : null;
    const drvErrAt = candidateDrvErr ? Math.max(drvLaunch ? launchTime(drvLaunch) : 0, ms(candidateDrvErr.createdAt || 0)) : 0;
    const drvCleared = Boolean(candidateDrvErr && drvErrAt > 0 && (
      (latestLaunch && latestLaunch.state === 'done' && launchTime(latestLaunch) > drvErrAt)
      || (detail && !detail.error && detail.okAt > drvErrAt)
      || (workingActive && ms(workingActive.time?.busy || workingActive.time?.started || workingActive.time?.created || 0) > drvErrAt)
    ));
    const currentDrvErr = drvCleared ? null : candidateDrvErr;
    const pastDrvErrs = ownerErrs.filter(s => s !== currentDrvErr);

    const sessErr = (currentSid && sessionErrors[currentSid]) || (row?.session_id && sessionErrors[row.session_id]) || null;
    const activeSessErr = sessErr && (!workingActive || sessErr.at >= ms(workingActive.time?.busy || 0)) ? sessErr : null;

    const hasFailure = Boolean(currentDrvErr || activeLaunchErr || activeSessErr);
    const isWorkingRaw = (Boolean(row && !row.idle) || Boolean(workingActive)) && a.lane_up !== false;
    const state = a.lane_up === false ? 'down'
      : hasFailure ? 'failed'
      : blockedOn.has(a.agent) ? 'blocked'
      : isWorkingRaw ? (activityAt && now - activityAt > STUCK_MS ? 'stuck' : 'working')
      : benched ? 'benched' : 'idle';
    const working = !['down', 'failed'].includes(state) && (Boolean(row && !row.idle) || Boolean(workingActive));
    const blocked = state === 'blocked';

    // Pick clearest primary failure reason for this agent, with time, job/ticket, and reset info
    let issue = null;
    if (a.lane_up === false) {
      issue = { text: `${row?.lane || a.lane || 'Lane'} is down`, raw: 'lane_up: false', source: 'agents', at: now };
    } else if (activeSessErr) {
      issue = {
        text: humanError(activeSessErr.message || activeSessErr.type),
        raw: activeSessErr.message || activeSessErr.type,
        source: 'session',
        at: activeSessErr.at,
        sessionId: currentSid,
        ticket: row?.last_ticket || blockedOn.get(a.agent)?.id || null,
      };
    } else if (activeLaunchErr) {
      const drvNote = currentDrvErr?.alive === false ? ' · CLI process dead (alive: false)' : '';
      issue = {
        text: `${humanError(activeLaunchErr.error || activeLaunchErr.state)}${drvNote}`,
        raw: activeLaunchErr.error || activeLaunchErr.state,
        source: 'launch',
        at: launchErrAt,
        sessionId: activeLaunchErr.session_id || currentSid,
        ticket: activeLaunchErr.ticket || row?.last_ticket || null,
      };
    } else if (currentDrvErr) {
      const raw = currentDrvErr.last_error || drvLaunch?.error || (currentDrvErr.alive === false ? 'CLI process dead (alive: false)' : 'Driver session in error state');
      issue = {
        text: humanError(raw),
        raw,
        source: currentDrvErr.last_error ? 'driver' : drvLaunch ? 'launch' : 'driver',
        at: drvErrAt || now,
        sessionId: currentDrvErr.id,
        ticket: drvLaunch?.ticket || row?.last_ticket || null,
      };
    }
    if (issue) {
      if (issue.text === 'Usage limit reached') {
        const resets = limitResetFor(a.model, issue.raw, limits, now);
        if (resets) issue.text = `Usage limit reached (resets ${resets})`;
      }
      if (issue.ticket && ticketById.has(issue.ticket)) {
        issue.ticketText = firstLine(ticketById.get(issue.ticket).request);
      }
    }

    const recentFailures = [
      ...(activeSessErr ? [{ at: activeSessErr.at, text: humanError(activeSessErr.message || activeSessErr.type), raw: activeSessErr.message || activeSessErr.type, source: 'session' }] : []),
      ...launchErrList.slice(0, 4).map(l => ({ at: launchTime(l), text: humanError(l.error || l.state), raw: l.error || l.state, source: 'launch', sessionId: l.session_id, ticket: l.ticket || null })),
      ...pastDrvErrs.map(d => {
        const ml = launches.find(l => l.session_id === d.id && (l.state === 'failed' || l.state === 'timeout'));
        const raw = d.last_error || ml?.error || (d.alive === false ? 'CLI process dead (alive: false)' : `Driver session ${d.id} in error`);
        return { at: Math.max(ml ? launchTime(ml) : 0, ms(d.createdAt || 0)), text: `${humanError(raw)} (older session)`, raw, source: 'driver', sessionId: d.id };
      }),
    ].sort((x, y) => y.at - x.at).slice(0, 5);

    const drvMatch = currentSid ? driverBySid.get(currentSid) : null;
    const rawTokens = row?.tokens;
    const fallbackTokens = rawTokens === null || rawTokens === undefined ? driverTokens(drvMatch) : null;
    const tokensKnown = (rawTokens !== null && rawTokens !== undefined) || fallbackTokens !== null;
    const tokens = rawTokens !== null && rawTokens !== undefined ? rawTokens : fallbackTokens;

    const allSessions = new Set([...(row?.session_id && activeRows.length ? [row.session_id] : []), ...rows.filter(r => r.session_id && !r.idle).map(r => r.session_id), ...activeRows.map(x => x.id)]);
    const runningLaunch = agentLaunchList.find(l => l.state === 'running') || null;
    const runningTicket = runningTicketByAgent.get(a.agent) || null;
    const dirCwd = live?.cwd || workingActive?.location?.directory || null;
    let nowDoing = null;
    if (working) {
      const liveFresh = live && (!detail?.nowAt || (live.at || 0) >= detail.nowAt);
      if (liveFresh && (live.kind !== 'step' || !detail?.nowLabel)) {
        nowDoing = live;
      } else if (detail?.nowLabel) {
        nowDoing = { label: detail.nowLabel, at: detail.nowAt || lastAt, cwd: dirCwd };
      } else if (live) {
        nowDoing = live;
      } else if (runningTicket) {
        nowDoing = { label: `${runningTicket.id}: ${firstLine(runningTicket.request)}`, at: ms(runningTicket.hops?.at(-1)?.started || lastAt), cwd: dirCwd };
      } else if (runningLaunch?.ticket) {
        nowDoing = { label: `working on ${runningLaunch.ticket}`, at: launchTime(runningLaunch) || lastAt, cwd: dirCwd };
      } else if (workingActive) {
        nowDoing = { label: `active in ${shortDir(dirCwd) || 'session'}`, at: ms(workingActive.time?.updated || workingActive.time?.busy || lastAt), cwd: dirCwd };
      } else {
        nowDoing = { label: 'turn running', at: lastAt };
      }
    }

    return {
      id: a.agent, name: a.agent, role, job, on: !benched, hasRole: Boolean(role), column: columnOf(role), state, working, blocked,
      model: a.model || 'unknown model', lane: row?.lane || workingActive?.driver || a.lane || '', avatar: a.avatar || null,
      session: currentSid, tokens, tokensKnown, limit: row?.limit || 150_000,
      today: today.get(a.agent) ?? null, lastAt, activityAt, ticket: blockedOn.get(a.agent)?.id || runningTicket?.id || runningLaunch?.ticket || row?.last_ticket || null,
      issue, recentFailures, nowDoing,
      activeCount: allSessions.size,
      queuedCount: queuedCounts[a.agent] ?? null,
      cwd: dirCwd,
    };
  });
  return [...named, ...ticketSeats(tickets, agents)];
}

/** Every hand-off, newest first: ticket stages (solid) and agent messages (dashed). */
export function moves({ tickets = [], handshakes = [] }) {
  const out = [];
  for (const t of tickets) {
    const sender = t.from || HUMAN;
    let from = sender;
    for (const [i, hop] of (t.hops || []).entries()) {
      if (hop.agent !== from) {
        out.push({ id: `${t.id}:${i}`, kind: 'ticket', from, to: hop.agent, at: ms(hop.started), text: String(t.request || ''), stage: hop.stage, ticket: t.id, sender, state: t.state, request: String(t.request || ''), session_id: hop.session_id || null });
      }
      from = hop.agent;
    }
  }
  for (const m of handshakes) {
    if (!m.sender || m.sender === m.recipient) continue;
    const topic = String(m.topic || '');
    out.push({ id: `${m.msg_id}:${m.recipient}`, kind: 'message', from: m.sender, to: m.recipient, at: ms(m.created_at), text: /^send-/i.test(topic) ? 'Message, click to read' : firstLine(topic) || 'Message, click to read', topic, item_id: m.item_id || null, session_id: m.session_id || null, stage: (m.needs || []).join(', '), ticket: null, state: m.state });
  }
  const returned = new Set();
  const seenByTicket = new Map();
  for (const move of [...out].filter(m => m.kind === 'ticket').sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))) {
    const seen = seenByTicket.get(move.ticket) || new Set();
    if (seen.has(move.to)) returned.add(move.id);
    seen.add(move.from); seen.add(move.to);
    seenByTicket.set(move.ticket, seen);
  }
  return out.map(move => returned.has(move.id) ? { ...move, sentBack: true } : move).sort((a, b) => b.at - a.at);
}

/** One line per direction and kind, carrying its newest move. After six hours a line leaves the map; the hand-off log still has it. */
export function lines(list, now, includeOld = false) {
  const by = new Map();
  for (const m of list) {
    if (!includeOld && now - m.at > LINE_MS) continue;
    const key = `${m.from}>${m.to}>${m.kind}${m.ticket ? `>${m.ticket}` : ''}`;
    const hit = by.get(key);
    if (hit) { hit.count += 1; hit.moves.push(m); if (m.at > hit.at) Object.assign(hit, m); }
    else by.set(key, { key, ...m, count: 1, moves: [m] });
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

/** Unified list of real problems across launches, work-log, escalated/dead handshakes, session errors, and limits. */
export function incidents({ launches = [], workLogErrors = [], workLog = [], handshakes = [], sessionErrors = {}, limitsErrors = [], limitsWarnings = [], drivers = [], context = [] }, now) {
  const out = [];
  const contextBySid = new Map(context.filter(c => c.session_id).map(c => [c.session_id, c.agent]));
  const driverBySid = new Map(drivers.flatMap(d => (d.sessions || []).map(s => [s.id, s])).filter(([id]) => id));
  const launchBySid = new Map();
  for (const l of [...launches].sort((a, b) => launchTime(b) - launchTime(a))) {
    if (l.session_id && l.agent && !launchBySid.has(l.session_id)) launchBySid.set(l.session_id, l.agent);
  }
  for (const l of launches) {
    if (l.state !== 'failed' && l.state !== 'timeout') continue;
    const at = launchTime(l);
    if (at && now - at > 48 * 3600_000) continue;
    out.push({
      id: `launch:${l.id}`,
      at,
      kind: 'problem',
      badge: l.state === 'timeout' ? 'timeout' : 'failed turn',
      agent: l.agent,
      ticket: l.ticket || null,
      routeText: l.agent,
      text: humanError(l.error || l.state),
      detail: l.error || '',
    });
  }
  for (const w of workLogErrors) {
    const at = ms(w.at || 0);
    if (at && now - at > 48 * 3600_000) continue;
    out.push({
      id: `wlerr:${w.id}`,
      at,
      kind: 'problem',
      badge: w.kind || 'work error',
      agent: w.agent || null,
      routeText: w.agent || 'fleet',
      text: humanError(w.explanation || w.kind),
      detail: w.explanation || '',
    });
  }
  for (const w of workLog) {
    if (!['failed', 'blocked', 'refused'].includes(w.status)) continue;
    const at = ms(w.at || 0);
    out.push({
      id: `wl:${w.item_id}:${w.seq}`,
      at,
      kind: 'problem',
      badge: w.status,
      agent: w.agent || null,
      routeText: w.agent || w.item_id,
      text: humanError(w.explanation || w.reason || w.status),
      detail: w.explanation || '',
    });
  }
  for (const m of handshakes) {
    if (m.state !== 'escalated' && m.state !== 'dead') continue;
    const at = ms(m.updated_at || m.created_at || 0);
    if (at && now - at > 48 * 3600_000) continue;
    const detail = m.detail && m.detail !== 'admitted' ? humanError(m.detail) : (m.state === 'dead' ? 'undelivered' : 'no reply before escalation');
    out.push({
      id: `hs:${m.msg_id}`,
      at,
      kind: 'problem',
      badge: m.state,
      from: m.sender,
      to: m.recipient,
      agent: m.recipient,
      routeText: `${m.sender || '?'} → ${m.recipient}`,
      text: `${detail}${m.topic ? ` — ${firstLine(m.topic)}` : ''}`,
      detail: m.detail || m.topic || '',
    });
  }
  for (const [sid, err] of Object.entries(sessionErrors)) {
    const agent = err.agent || contextBySid.get(sid) || null;
    out.push({
      id: `sesserr:${sid}:${err.at}`,
      at: ms(err.at || now),
      kind: 'problem',
      badge: 'turn error',
      agent,
      routeText: agent || sid,
      text: humanError(err.message || err.type),
      detail: err.message || '',
    });
  }
  for (const d of drivers) {
    for (const s of d.sessions || []) {
      if (s.state !== 'error' && s.alive !== false) continue;
      const owner = resolveSessionOwner({ ...s, driverName: d.name }, { contextBySid, driverBySid, launchBySid });
      if (!launches.some(l => l.session_id === s.id && (l.state === 'failed' || l.state === 'timeout'))) {
        out.push({
          id: `drverr:${s.id || owner}`,
          at: ms(s.createdAt || now),
          kind: 'problem',
          badge: 'driver error',
          agent: owner,
          routeText: owner || d.name,
          text: humanError(s.last_error || (s.alive === false ? 'CLI process dead (alive: false)' : 'Driver session error')),
          detail: s.last_error || `session ${s.id || ''}`,
        });
      }
    }
  }
  for (const e of limitsErrors) {
    out.push({
      id: `limerr:${e.provider}`,
      at: ms(e.at || now),
      kind: 'problem',
      badge: 'quota probe',
      agent: null,
      routeText: e.provider || 'limits',
      text: humanError(e.error),
      detail: e.error || '',
    });
  }
  for (const w of limitsWarnings) {
    out.push({
      id: `limwarn:${w.provider}:${w.window}`,
      at: ms(w.read_at || now),
      kind: 'problem',
      badge: 'quota warn',
      agent: null,
      routeText: `${w.provider}${w.group ? ` (${w.group})` : ''}`,
      text: `${w.window} limit at ${w.used_percent}%`,
      detail: w.resets_at ? `Resets ${until(w.resets_at, now)}` : '',
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Agents worth showing by default: active in the last day, in trouble, or on a line. */
export function active(list, links, now) {
  const seen = new Set(links.flatMap(l => [l.from, l.to]));
  return list.filter(s => seen.has(s.id) || s.state === 'working' || isTrouble(s.state) || (s.lastAt && now - s.lastAt < DAY_MS));
}

export const SIZE = { width: 1060, w: 185, h: 82, top: 40, row: 102 };
export const STAGE_COLORS = { plan: '#7c3aed', build: '#0369a1', test: '#15803d', accept: '#be185d', support: '#475569' };
export const COMM_COLORS = { ticket: '#38bdf8', message: '#a78bfa' };
/** Fixed places for a set of stations. The person sits above Plan, where requests start. */
export function layout(list, { person = true, minWidth = SIZE.width, minHeight = 0 } = {}) {
  const cols = COLUMNS.map(c => ({ ...c, items: list.filter(s => s.column === c.id) }));
  if (person) cols[0].items = [{ id: HUMAN, name: HUMAN_NAME, role: null, job: null, column: 'plan', state: 'you' }, ...cols[0].items];
  const used = cols.filter(c => c.items.length);
  const width = Math.max(SIZE.width, Math.round(minWidth || 0));
  const most = Math.max(3, ...used.map(c => c.items.length));
  const height = Math.max(SIZE.top + most * SIZE.row, Math.round(minHeight));
  const step = width / Math.max(1, used.length);
  const nodes = [];
  used.forEach((c, i) => {
    c.x = step * (i + 0.5);
    const free = (height - SIZE.top) / c.items.length;
    c.items.forEach((s, j) => nodes.push({ ...s, x: c.x, y: SIZE.top + free * (j + 0.5) }));
  });
  return { nodes, columns: used.map(({ id, name, x }) => ({ id, name, x })), width, height };
}

/** Stable, branch-first circle positions for Topology. */
export function circleLayout(list, tickets = [], links = [], { minWidth = SIZE.width, minHeight = 0, viewportWidth = minWidth } = {}) {
  const width = Math.max(1, Math.round(minWidth || 1));
  const availableHeight = Math.max(1, Math.round(minHeight || 1));
  const byId = new Map(list.map(s => [s.id, s]));
  const ticketRows = (tickets || []).map(t => {
    const hops = t.hops || [], firstAt = ms(hops[0]?.started || 0);
    const ids = [HUMAN], route = new Map([[HUMAN, HUMAN]]), rowNodes = new Map(), participants = new Set();
    const addAgent = agent => {
      const seat = list.find(s => s.seat && s.ticket === String(t.id) && s.name === agent);
      const named = list.find(s => !s.seat && s.id === agent);
      if (seat) {
        route.set(agent, seat.id); route.set(seat.id, seat.id);
        rowNodes.set(seat.id, { ...seat, ticketBlocked: t.state === 'blocked' && hops.at(-1)?.agent === agent });
        if (!ids.includes(seat.id)) ids.push(seat.id);
      } else if (named) {
        const id = `ticket-agent:${encodeURIComponent(t.id)}:${encodeURIComponent(named.id)}`;
        route.set(agent, id); route.set(named.id, id); participants.add(named.id);
        rowNodes.set(id, { ...named, id, agentId: named.id, ticketBranchAgent: true, ticketBlocked: t.state === 'blocked' && hops.at(-1)?.agent === agent, workspace: t.workspace || 'Unknown project', ticket: String(t.id), stage: t.stage || 'unknown stage', request: firstLine(t.request) });
        if (!ids.includes(id)) ids.push(id);
      }
    };
    if (t.from && t.from !== HUMAN) addAgent(t.from);
    for (const hop of hops) addAgent(hop.agent);
    const branchIds = ids.filter(id => id === HUMAN || rowNodes.has(id));
    return { ticket: t, ids: branchIds, rowNodes, route, participants, firstAt, seatCount: branchIds.length - 1, inUse: ['open', 'blocked'].includes(t.state) };
  }).filter(row => row.ids.length > 1 && (row.inUse || list.some(s => s.seat && s.ticket === String(row.ticket.id))))
    .sort((a, b) => Number(b.inUse) - Number(a.inUse) || a.firstAt - b.firstAt || String(a.ticket.id).localeCompare(String(b.ticket.id)));

  const activeTicketRows = ticketRows.filter(row => row.inUse);
  const activeTicketAgents = new Set(activeTicketRows.flatMap(row => [
    row.ticket.from, ...(row.ticket.hops || []).map(hop => hop.agent),
    ...row.ids.slice(1),
    ...[...row.rowNodes.values()].flatMap(node => [node.id, node.agentId, node.name]),
  ]));
  const activeNamed = list.filter(s => s.working && !s.seat
    && !activeTicketAgents.has(s.id) && !activeTicketAgents.has(s.name));
  const laneMetrics = (radius, rows) => {
    const cell = radius * 2 + 36;
    const maxSeats = Math.max(1, ...rows.map(row => Math.min(4, Math.max(1, row.seatCount))));
    const seatsPerRow = Math.max(1, Math.min(maxSeats, Math.floor((width - 28) / cell)));
    const laneWidth = 28 + seatsPerRow * cell;
    const lanesPerRow = Math.max(1, Math.floor(width / laneWidth));
    const ticketRowHeight = row => Math.max(1, Math.ceil(row.seatCount / seatsPerRow)) * (radius * 2 + 74) + 38;
    const ticketHeight = rows => {
      let h = 0;
      for (let i = 0; i < rows.length; i += lanesPerRow) h += Math.max(...rows.slice(i, i + lanesPerRow).map(ticketRowHeight)) + 12;
      return h;
    };
    const activePerRow = Math.max(1, Math.floor(width / cell));
    const workingHeight = activeNamed.length
      ? 32 + 38 + Math.ceil(activeNamed.length / activePerRow) * (radius * 2 + 74) + 12
      : 0;
    const activeHeight = radius * 2 + 94 + ticketHeight(rows) + workingHeight;
    return { cell, seatsPerRow, laneWidth, lanesPerRow, ticketRowHeight, ticketHeight, activeHeight };
  };
  let circleR = 34, metrics = laneMetrics(circleR, activeTicketRows);
  for (let radius = 60; radius >= 34; radius -= 1) {
    const attempt = laneMetrics(radius, activeTicketRows);
    if (attempt.activeHeight <= availableHeight) { circleR = radius; metrics = attempt; break; }
  }
  const nextRadiusHeight = circleR < 60 ? laneMetrics(circleR + 1, activeTicketRows).activeHeight : null;
  const { cell } = metrics;
  const centerX = width / 2, jayY = circleR + 8, busY = jayY + circleR + 58;
  const nodes = [{ id: HUMAN, name: HUMAN_NAME, state: 'you', x: centerX, y: jayY, radius: Math.max(circleR, 39), human: true }];
  const placed = new Set([HUMAN]), ticketParticipants = new Set(), routes = new Map(), branches = [];
  const branchPaths = [];
  let cursorY = busY + 28;
  const placeTicketRows = rows => {
    const { seatsPerRow, laneWidth, lanesPerRow, ticketRowHeight } = laneMetrics(circleR, rows);
    for (let start = 0; start < rows.length; start += lanesPerRow) {
      const group = rows.slice(start, start + lanesPerRow);
      const rowHeight = Math.max(...group.map(ticketRowHeight));
      group.forEach((row, laneIndex) => {
        const laneX = laneIndex * laneWidth, slots = [], firstIds = row.ids.slice(1);
        const firstCenterY = cursorY + 48 + 14 + circleR;
        firstIds.forEach((id, j) => {
          const station = row.rowNodes.get(id) || byId.get(id);
          if (!station) return;
          placed.add(id);
          const foldRow = Math.floor(j / seatsPerRow), slot = j % seatsPerRow;
          const x = laneX + 28 + cell * (slot + 0.5), y = firstCenterY + foldRow * (circleR * 2 + 74);
          nodes.push({ ...station, x, y, radius: circleR, branch: String(row.ticket.id) });
          slots.push({ id, x, y, foldRow, slot });
        });
        row.participants.forEach(id => ticketParticipants.add(id));
        routes.set(String(row.ticket.id), row.route);
        const labelCenterX = laneX + laneWidth / 2;
        const branch = { ticket: row.ticket, ids: row.ids, top: cursorY, y: cursorY, laneX, laneWidth, labelCenterX, firstAt: row.firstAt, foldRows: Math.ceil(row.seatCount / seatsPerRow), slots, side: labelCenterX < centerX ? -1 : 1, inUse: row.inUse };
        branches.push(branch);
        const side = branch.side, startX = centerX + side * 82, gutterX = laneX + 14;
        const jayEdgeX = centerX + side * Math.max(circleR, 39);
        for (const id of firstIds) {
          const target = nodes.find(node => node.id === id);
          if (!target) continue;
          const approachY = target.y - circleR - 13;
          branchPaths.push({
            ticket: row.ticket.id, target: id, agent: target.agentId || target.name,
            points: [[jayEdgeX, jayY], [startX, jayY], [startX, busY], [gutterX, busY],
              [gutterX, approachY], [target.x, approachY], [target.x, target.y - circleR]],
          });
        }
      });
      cursorY += rowHeight + 12;
    }
  };
  placeTicketRows(activeTicketRows);
  const activeStartY = cursorY + 32;
  const activePerRow = Math.max(1, Math.floor(width / cell));
  activeNamed.forEach((station, i) => {
    const x = cell * (i % activePerRow + 0.5), y = activeStartY + 38 + circleR + Math.floor(i / activePerRow) * (circleR * 2 + 74);
    placed.add(station.id); nodes.push({ ...station, x, y, radius: circleR, conversation: false });
  });
  cursorY = activeStartY + (activeNamed.length ? 38 + Math.ceil(activeNamed.length / activePerRow) * (circleR * 2 + 74) : 0) + 12;
  placeTicketRows(ticketRows.filter(row => !row.inUse));
  const idle = list.filter(s => !placed.has(s.id) && !ticketParticipants.has(s.id)
    && !activeTicketAgents.has(s.id) && !activeTicketAgents.has(s.name));
  const idleCols = Math.max(1, Math.floor(width / cell));
  const idleY = cursorY + 44;
  idle.forEach((station, i) => nodes.push({ ...station, x: cell * (i % idleCols + 0.5), y: idleY + 38 + circleR + Math.floor(i / idleCols) * (circleR * 2 + 74), radius: circleR, idle: true }));
  const labels = [];
  for (const branch of branches) {
    labels.push({ kind: 'ticket-title', x: branch.laneX + 28, y: branch.top, width: branch.laneWidth - 28, height: 16, ticket: branch.ticket.id });
    labels.push({ kind: 'ticket-number', x: branch.laneX + 28, y: branch.top + 16, width: branch.laneWidth - 28, height: 16, ticket: branch.ticket.id });
    labels.push({ kind: 'ticket-project-stage', x: branch.laneX + 28, y: branch.top + 32, width: branch.laneWidth - 28, height: 16, ticket: branch.ticket.id });
  }
  if (activeNamed.length) labels.push({ kind: 'group-title', x: 8, y: activeStartY, width: Math.max(120, width - 16), height: 24, group: 'working' });
  labels.push({ kind: 'group-title', x: 8, y: idleY, width: Math.max(120, width - 16), height: 24, group: 'idle' });
  for (const node of nodes) {
    const r = node.radius || circleR;
    const widthLimit = node.human ? 140 : cell;
    const labelWidth = Math.max(1, Math.min(widthLimit, node.x * 2, (width - node.x) * 2));
    labels.push({ kind: 'name-status', x: node.x - labelWidth / 2, y: node.y + r + 12, width: labelWidth, height: 38, id: node.id });
  }
  const height = Math.max(availableHeight, idleY + Math.max(1, Math.ceil(idle.length / idleCols)) * (circleR * 2 + 74) + 14, cursorY + 24);
  const alias = new Map();
  for (const route of routes.values()) for (const [agent, id] of route) if (agent !== HUMAN && !alias.has(agent)) alias.set(agent, id);
  const messageLinks = (links || []).filter(l => l.kind === 'message' && (byId.has(l.from) || alias.has(l.from)) && (byId.has(l.to) || alias.has(l.to)));
  const connectedIds = new Set(messageLinks.flatMap(l => [l.from, l.to]));
  const linkPaths = (links || []).flatMap(link => {
    const route = link.ticket ? routes.get(String(link.ticket)) : null;
    const from = route?.get(link.from) || alias.get(link.from) || link.from;
    const to = route?.get(link.to) || alias.get(link.to) || link.to;
    const a = nodes.find(node => node.id === from), b = nodes.find(node => node.id === to);
    if (!a || !b || from === HUMAN || to === HUMAN) return [];
    const d = circleCurve(a, b, false, nodes, width, height, labels);
    const match = d.match(/^M([\d.-]+) ([\d.-]+)Q([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)$/);
    if (!match) return [];
    const [ax, ay, cx, cy, bx, by] = match.slice(1).map(Number);
    const points = [];
    for (let t = 0.08; t < 1; t += 0.08) {
      const u = 1 - t;
      points.push([u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by]);
    }
    return [{ ticket: link.ticket || null, kind: link.kind, points }];
  });
  return { nodes, branches, routes, alias, labels, branchPaths, linkPaths, width, height, centerX, centerY: jayY, idleCount: idle.length, idleY, activeY: activeStartY, activeCount: activeNamed.length, circleR, inUseHeight: metrics.activeHeight, nextRadiusHeight, seatOffset: 0, seatStep: cell, rowStep: circleR * 2 + 74, seatsPerRow: metrics.seatsPerRow, lanesPerRow: metrics.lanesPerRow, busY };
}

/** Curve between circle rims; sent-back work gets a distinct bow. */
export function circleCurve(a, b, returning = false, others = [], width = SIZE.width, height = Infinity, labels = []) {
  const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy) || 1;
  const nx = -dy / distance, ny = dx / distance;
  const bow = Math.min(90, distance * 0.13);
  const scales = returning ? [1.1, -1.1, 1.8, -1.8, 2.5, -2.5] : [0, 0.45, -0.45, 1, -1, 1.8, -1.8];
  const options = scales.map(scale => {
    const cx = (a.x + b.x) / 2 + nx * bow * scale, cy = (a.y + b.y) / 2 + ny * bow * scale;
    let score = 0;
    for (let t = 0.08; t < 0.94; t += 0.08) {
      const x = (1 - t) ** 2 * a.x + 2 * t * (1 - t) * cx + t * t * b.x;
      const y = (1 - t) ** 2 * a.y + 2 * t * (1 - t) * cy + t * t * b.y;
      if (x < 12 || x > width - 12 || y < 8 || y > height - 8) score += 5;
      for (const o of others) {
        if (o === a || o === b) continue;
        if (Math.hypot(x - o.x, y - o.y) < (o.radius || 25) + 8) score += 5;
        if (x > o.x - 68 && x < o.x + 68 && y > o.y + (o.radius || 25) + 4 && y < o.y + (o.radius || 25) + 40) score += 4;
      }
      for (const box of labels) {
        if (x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height) score += 8;
      }
    }
    return { cx, cy, score };
  });
  const { cx, cy } = options.reduce((best, option) => option.score < best.score ? option : best);
  const rim = (p, radius) => {
    const vx = cx - p.x, vy = cy - p.y, len = Math.hypot(vx, vy) || 1;
    return [p.x + vx / len * (radius + 2), p.y + vy / len * (radius + 2)];
  };
  const [x1, y1] = rim(a, a.radius || 25), [x2, y2] = rim(b, b.radius || 25);
  const n = v => Math.round(v * 10) / 10;
  return `M${n(x1)} ${n(y1)}Q${n(cx)} ${n(cy)} ${n(x2)} ${n(y2)}`;
}

/** How much of a curve runs through stations it does not belong to (their edges included). */
function crossings(a, b, cx, cy, { others, width, height, taken }) {
  // Two lines bent through the same point would lie on top of each other.
  let hits = taken.some(c => Math.hypot(c.x - cx, c.y - cy) < 45) ? 12 : 0;
  for (let t = 0.04; t < 1; t += 0.04) {
    const x = (1 - t) ** 2 * a.x + 2 * t * (1 - t) * cx + t * t * b.x, y = (1 - t) ** 2 * a.y + 2 * t * (1 - t) * cy + t * t * b.y;
    if (y < 34 || y > height - 12 || x < 12 || x > width - 12) hits += 3; // over the column names, or off the map
    for (const o of others) if (Math.abs(x - o.x) < SIZE.w / 2 + 6 && Math.abs(y - o.y) < SIZE.h / 2 + 6) hits += 1;
  }
  return hits;
}

/** A curved path between two stations, rim to rim, bowed to miss `others`, the map's edges and the bends in `taken`. */
export function curve(a, b, kind = 'ticket', { others = [], width = SIZE.width, height = Infinity, taken = [] } = {}) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
  const bow = Math.min(90, d * 0.16) * (kind === 'message' ? 1.7 : 1) + 8;
  const tries = [1, 1.8, -1, -1.8, 0.3, 2.8, -2.8, 4, -4].map(k => {
    const x = (a.x + b.x) / 2 + (dy / d) * bow * k, y = (a.y + b.y) / 2 - (dx / d) * bow * k;
    return { x, y, hits: crossings(a, b, x, y, { others, width, height, taken }) };
  });
  const { x: cx, y: cy } = tries.reduce((best, c) => (c.hits < best.hits ? c : best));
  taken.push({ x: cx, y: cy });
  const rim = (p, gap) => { const vx = cx - p.x, vy = cy - p.y, v = Math.hypot(vx, vy) || 1; const edge = Math.min(SIZE.w / 2 / Math.abs(vx / v || 1e-9), SIZE.h / 2 / Math.abs(vy / v || 1e-9)) + gap; return [p.x + vx / v * edge, p.y + vy / v * edge]; };
  const [x1, y1] = rim(a, 2), [x2, y2] = rim(b, 4);
  const n = v => Math.round(v * 10) / 10;
  return { d: `M${n(x1)} ${n(y1)}Q${n(cx)} ${n(cy)} ${n(x2)} ${n(y2)}` };
}
