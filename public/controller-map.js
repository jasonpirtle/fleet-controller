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
  const viewportHeight = Math.max(1, Math.round(minHeight || 1));
  const phone = width < 620;
  const circleR = Math.min(52, Math.max(34, Math.round(42 + (width - 901) * 10 / 651)));
  const diameter = circleR * 2, ringDiameter = diameter + 26, byId = new Map(list.map(s => [s.id, s]));
  const ticketRows = (tickets || []).map(ticket => {
    const hops = ticket.hops || [], route = new Map([[HUMAN, HUMAN]]), rowNodes = new Map(), ids = [HUMAN], participants = new Set();
    const addAgent = (agent, stage = '') => {
      if (!agent || agent === HUMAN) return;
      const seat = list.find(s => s.seat && s.ticket === String(ticket.id) && s.name === agent);
      const named = list.find(s => !s.seat && s.id === agent);
      const station = seat || named;
      if (!station) return;
      const id = seat ? seat.id : `ticket-agent:${encodeURIComponent(ticket.id)}:${encodeURIComponent(station.id)}`;
      route.set(agent, id); route.set(station.id, id);
      rowNodes.set(id, {
        ...station, id, agentId: seat ? station.agentId : station.id,
        ticketBranchAgent: !seat, ticketBlocked: ticket.state === 'blocked' && hops.at(-1)?.agent === agent,
        ticket: String(ticket.id), workspace: ticket.workspace || 'Unknown project',
        stage: stage || rowNodes.get(id)?.stage || '', request: firstLine(ticket.request),
      });
      if (!seat) participants.add(station.id);
      if (!ids.includes(id)) ids.push(id);
    };
    if (ticket.from && ticket.from !== HUMAN) addAgent(ticket.from);
    for (const hop of hops) addAgent(hop.agent, hop.stage || '');
    return {
      ticket, ids, rowNodes, route, participants,
      firstAt: ms(hops[0]?.started || 0), seatCount: ids.length - 1,
      inUse: ['open', 'blocked'].includes(ticket.state),
    };
  }).filter(row => row.ids.length > 1 && (row.inUse || list.some(s => s.seat && s.ticket === String(row.ticket.id))))
    .sort((a, b) => Number(b.inUse) - Number(a.inUse) || a.firstAt - b.firstAt || String(a.ticket.id).localeCompare(String(b.ticket.id)));

  const activeRows = ticketRows.filter(row => row.inUse), finishedRows = ticketRows.filter(row => !row.inUse);
  const activeTicketAgents = new Set(activeRows.flatMap(row => [
    row.ticket.from, ...(row.ticket.hops || []).map(hop => hop.agent),
    ...row.ids.slice(1), ...[...row.rowNodes.values()].flatMap(node => [node.id, node.agentId, node.name]),
  ]));
  const activeNamed = list.filter(s => s.working && !s.seat && !activeTicketAgents.has(s.id) && !activeTicketAgents.has(s.name));
  const ticketAgentMax = Math.max(0, ...ticketRows.map(row => row.seatCount));
  const columns = phone ? 1 : Math.max(5, Math.min(ticketAgentMax + 1, Math.floor(width / (ringDiameter + 4))));
  const step = width / columns, seatsPerRow = phone ? 1 : Math.max(1, columns - 1);
  const branchPaths = [], branches = [], routes = new Map(), nodes = [], labels = [];
  const placed = new Set([HUMAN]), ticketParticipants = new Set();
  const titleRows = [];
  const rowGap = phone ? 18 : 10, foldStep = phone ? diameter + 68 : diameter + 100;
  let cursorY = phone ? circleR * 3 + 62 : 12;
  const placeTickets = rows => {
    for (const row of rows) {
      const folds = Math.max(1, Math.ceil(row.seatCount / seatsPerRow));
      const rowTop = cursorY, firstCenterY = rowTop + 24 + 36 + circleR;
      const slots = [], firstIds = row.ids.slice(1);
      firstIds.forEach((id, j) => {
        const station = row.rowNodes.get(id) || byId.get(id);
        if (!station) return;
        const fold = Math.floor(j / seatsPerRow), slot = j % seatsPerRow;
        const x = phone ? width / 2 : step * (slot + 1.5);
        const y = firstCenterY + fold * foldStep;
        nodes.push({ ...station, x, y, radius: circleR, branch: String(row.ticket.id), ticketOrder: j, fold });
        placed.add(id); slots.push({ id, x, y, fold, slot });
      });
      row.participants.forEach(id => ticketParticipants.add(id));
      routes.set(String(row.ticket.id), row.route);
      const firstAgentX = phone ? width / 2 : step * 1.5;
      const branch = {
        ticket: row.ticket, ids: row.ids, top: rowTop, y: firstCenterY,
        laneX: phone ? 12 : firstAgentX - circleR - 13, laneWidth: phone ? width - 24 : width - (firstAgentX - circleR - 13),
        labelCenterX: phone ? width / 2 : firstAgentX,
        firstAt: row.firstAt, foldRows: folds, slots, inUse: row.inUse,
      };
      branches.push(branch); titleRows.push(branch);
      const foldHeight = (folds - 1) * foldStep;
      cursorY += 24 + 36 + diameter + 58 + foldHeight + rowGap;
    }
  };
  placeTickets(activeRows);
  const activeEndY = cursorY;
  const workingStart = activeRows.length ? cursorY + 18 : cursorY + diameter + 72;
  activeNamed.forEach((station, i) => {
    const row = Math.floor(i / columns), col = i % columns;
    const x = phone ? width / 2 : step * (col + 0.5);
    const y = workingStart + 38 + circleR + row * foldStep;
    nodes.push({ ...station, x, y, radius: circleR, conversation: false });
    placed.add(station.id);
  });
  if (activeNamed.length) cursorY = workingStart + 38 + diameter + 58 + (Math.ceil(activeNamed.length / columns) - 1) * foldStep + rowGap;
  placeTickets(finishedRows);
  const idle = list.filter(s => !placed.has(s.id) && !ticketParticipants.has(s.id)
    && !activeTicketAgents.has(s.id) && !activeTicketAgents.has(s.name));
  const jayY = phone ? circleR + 22 : activeRows.length
    ? activeRows.reduce((sum, row) => sum + branches.find(branch => branch.ticket.id === row.ticket.id).y, 0) / activeRows.length
    : circleR + 28;
  const idleStart = Math.max(cursorY + 16,
    !activeRows.length && !activeNamed.length && !finishedRows.length ? jayY + diameter + 58 : 0);
  idle.forEach((station, i) => {
    const row = Math.floor(i / columns), col = i % columns;
    const x = phone ? width / 2 : step * (col + 0.5);
    const y = idleStart + 38 + circleR + row * foldStep;
    nodes.push({ ...station, x, y, radius: circleR, idle: true });
  });
  const centerX = phone ? width / 2 : step / 2;
  nodes.unshift({ id: HUMAN, name: HUMAN_NAME, state: 'you', x: centerX, y: jayY, radius: circleR, human: true });
  const jay = nodes[0];
  const quadratic = (a, control, b, samples = 12) => Array.from({ length: samples + 1 }, (_, i) => {
    const t = i / samples, u = 1 - t;
    return [u * u * a[0] + 2 * u * t * control[0] + t * t * b[0], u * u * a[1] + 2 * u * t * control[1] + t * t * b[1]];
  });
  for (const branch of branches) {
    const branchNodes = branch.ids.slice(1).map(id => nodes.find(node => node.id === id)).filter(Boolean);
    for (const [index, target] of branchNodes.entries()) {
      let points;
      if (phone) {
        points = [[jay.x + circleR + 14, jay.y], [width - 4, jay.y], [width - 4, target.y], [target.x + circleR + 14, target.y]];
      } else if (index === 0) {
        const corridorX = step;
        points = [[jay.x + circleR + 14, jay.y], [corridorX, jay.y], [corridorX, target.y], [target.x - circleR - 14, target.y]];
      } else {
        const corridorX = step, arcY = target.y - circleR - 13;
        points = [[jay.x + circleR + 14, jay.y], [corridorX, jay.y], [corridorX, arcY],
          ...quadratic([corridorX, arcY], [(corridorX + target.x) / 2, arcY - 30], [target.x, target.y - circleR - 14]).slice(1)];
      }
      branchPaths.push({ ticket: branch.ticket.id, target: target.id, agent: target.agentId || target.name, points });
    }
  }
  const alias = new Map();
  for (const route of routes.values()) for (const [agent, id] of route) if (agent !== HUMAN && !alias.has(agent)) alias.set(agent, id);
  const rimPoints = (a, b, gap = 5) => {
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1;
    const ux = dx / length, uy = dy / length;
    return [[a.x + ux * (circleR + gap), a.y + uy * (circleR + gap)],
      [b.x - ux * (circleR + gap), b.y - uy * (circleR + gap)]];
  };
  const linkPaths = (links || []).flatMap(link => {
    const route = link.ticket ? routes.get(String(link.ticket)) : null;
    const from = route?.get(link.from) || alias.get(link.from) || link.from;
    const to = route?.get(link.to) || alias.get(link.to) || link.to;
    const a = nodes.find(node => node.id === from), b = nodes.find(node => node.id === to);
    if (!a || !b || a.human || b.human) return [];
    if (link.kind === 'message' && !(a.branch && a.branch === b.branch && a.y === b.y && Math.abs(a.ticketOrder - b.ticketOrder) === 1)) return [];
    let points;
    if (link.kind === 'ticket' && link.sentBack && a.y === b.y) {
      const [start, end] = rimPoints(a, b, 14);
      points = quadratic(start, [(start[0] + end[0]) / 2, Math.min(start[1], end[1]) - 2 * (circleR + 24)], end);
    } else if (a.branch && a.branch === b.branch && a.fold !== b.fold) {
      points = [[a.x + circleR + 14, a.y], [width - 4, a.y], [width - 4, b.y], [b.x + circleR + 14, b.y]];
    } else if (a.y === b.y || a.x === b.x) points = rimPoints(a, b, 14);
    else points = rimPoints(a, b, 14);
    return [{ key: link.key, ticket: link.ticket || null, kind: link.kind, from, to, points }];
  });
  const idleY = idleStart, activeY = workingStart;
  for (const branch of branches) {
    labels.push({ kind: 'ticket-title', x: branch.laneX, y: branch.top, width: width - branch.laneX, height: 16, ticket: branch.ticket.id });
  }
  if (activeNamed.length) labels.push({ kind: 'group-title', x: 8, y: activeY, width: 100, height: 20, group: 'working' });
  labels.push({ kind: 'group-title', x: 8, y: idleY, width: 100, height: 20, group: 'idle' });
  for (const node of nodes) {
    const labelWidth = Math.max(1, Math.min(phone ? width - 24 : step - 16, node.x * 2, (width - node.x) * 2));
    labels.push({ kind: 'name-status', x: node.x - labelWidth / 2, y: node.y + circleR + 12, width: labelWidth, height: 38, id: node.id });
  }
  const rowCount = Math.ceil(idle.length / columns);
  const height = Math.max(viewportHeight, cursorY + 24, idle.length ? idleStart + 38 + diameter + 58 + (rowCount - 1) * foldStep : 0);
  return {
    nodes, branches, routes, alias, labels, branchPaths, linkPaths, width, height, centerX, centerY: jayY,
    idleCount: idle.length, idleY, activeY, activeCount: activeNamed.length, circleR, diameter,
    inUseHeight: activeEndY, nextRadiusHeight: null, seatOffset: 0, seatStep: step, rowStep: foldStep,
    seatsPerRow, lanesPerRow: 1, columns, phone,
  };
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
const STAGE_TO_COL = {
  route: 'plan', plan: 'plan',
  build: 'build',
  test: 'test',
  decide: 'accept', accept: 'accept',
};
const ORIGIN_LABELS = {
  'claude-code-jay-session': { name: 'Jay CLI', job: 'Claude Code session', code: 'JC' },
  'fleet-api': { name: 'fleet-api', job: 'system router', code: 'FA' },
};
const round1 = v => Math.round(v * 10) / 10;
const effectiveCol = s => (s.seat && STAGE_TO_COL[String(s.stage || '').toLowerCase()]) || s.column || 'support';
const nodeRank = n => {
  if (n.human) return 0;
  if (n.origin) return 1;
  if (['failed', 'down'].includes(n.state)) return 0;
  if (n.blocked || n.state === 'blocked' || n.state === 'stuck') return 1;
  if (n.working || n.state === 'working') return 2;
  if (n.seat && n.done) return 3;
  if (n.state === 'idle') return 4;
  return 5;
};

/**
 * Column-stage network layout for Topology Constellation.
 * Keeps each named agent once, includes active external origins and all 6h edges,
 * minimizes crossings via barycenter ordering, and routes skip/back arcs around node cards.
 */
export function constellationLayout(list = [], tickets = [], links = [], { minWidth = 912, minHeight = 460, knownAgents = null } = {}) {
  const widthFloor = Math.max(360, Math.round(minWidth || 912));
  const heightFloor = Math.max(320, Math.round(minHeight || 460));
  const phone = widthFloor < 640;

  const baseNodes = new Map();
  baseNodes.set(HUMAN, {
    id: HUMAN, name: HUMAN_NAME, job: null, column: 'origin', state: 'you',
    human: true, working: false, blocked: false,
  });
  for (const s of list) {
    baseNodes.set(s.id, { ...s, column: effectiveCol(s) });
  }

  // Add non-station originators (e.g. Jay CLI, fleet-api) only when connected to a visible station.
  const stationSet = new Set(list.map(s => s.id));
  const suppressedAgents = knownAgents instanceof Set ? knownAgents : null;
  for (const l of links) {
    for (const [end, other] of [[l.from, l.to], [l.to, l.from]]) {
      if (!end || baseNodes.has(end) || suppressedAgents?.has(end)) continue;
      if (!other || !stationSet.has(other)) continue;
      const meta = ORIGIN_LABELS[end] || { name: end, job: 'external', code: 'IO' };
      baseNodes.set(end, {
        id: end, name: meta.name, fullName: end, job: meta.job, code: meta.code || 'IO', column: 'origin',
        state: 'origin', origin: true, working: false, blocked: false,
      });
    }
  }

  // Keep only edges between visible nodes (skipping self-loops).
  const visibleEdges = links.filter(l => l.from && l.to && l.from !== l.to && baseNodes.has(l.from) && baseNodes.has(l.to));
  const connected = new Set();
  for (const e of visibleEdges) { connected.add(e.from); connected.add(e.to); }

  const allStations = [...baseNodes.values()];
  const denseIdleSplit = list.length > 16;
  const flowNodesList = [];
  const poolNodesList = [];
  for (const n of allStations) {
    const keepInFlow = !denseIdleSplit || n.human || n.origin || n.seat || n.working
      || n.blocked || isTrouble(n.state) || connected.has(n.id);
    if (keepInFlow) flowNodesList.push(n);
    else poolNodesList.push(n);
  }

  const colDefs = [
    { id: 'origin', name: 'Origin' },
    ...COLUMNS.map(c => ({ id: c.id, name: c.name })),
  ];
  const activeCols = colDefs
    .map(c => ({ ...c, items: flowNodesList.filter(n => n.column === c.id) }))
    .filter(c => c.id === 'origin' || c.items.length > 0);
  const colIndex = new Map(activeCols.map((c, idx) => [c.id, idx]));

  // Adjacency for barycenter ordering.
  const incoming = new Map(), outgoing = new Map();
  for (const e of visibleEdges) {
    if (!colIndex.has(baseNodes.get(e.from)?.column) || !colIndex.has(baseNodes.get(e.to)?.column)) continue;
    (outgoing.get(e.from) || outgoing.set(e.from, []).get(e.from)).push(e.to);
    (incoming.get(e.to) || incoming.set(e.to, []).get(e.to)).push(e.from);
  }

  // Initial deterministic order inside each column.
  for (const col of activeCols) {
    col.items.sort((a, b) => {
      const ca = connected.has(a.id) ? 0 : 1, cb = connected.has(b.id) ? 0 : 1;
      if (ca !== cb) return ca - cb;
      const ra = nodeRank(a), rb = nodeRank(b);
      if (ra !== rb) return ra - rb;
      return String(a.name).localeCompare(String(b.name));
    });
  }

  // 2-pass barycenter crossing reduction across columns.
  const orderMap = () => {
    const pos = new Map();
    for (const col of activeCols) {
      const len = Math.max(1, col.items.length);
      col.items.forEach((n, i) => pos.set(n.id, (i + 0.5) / len));
    }
    return pos;
  };
  for (let pass = 0; pass < 2; pass += 1) {
    let pos = orderMap();
    for (let c = 1; c < activeCols.length; c += 1) {
      const col = activeCols[c];
      col.items.sort((a, b) => {
        const na = (incoming.get(a.id) || []).filter(id => (colIndex.get(baseNodes.get(id)?.column) ?? 99) < c);
        const nb = (incoming.get(b.id) || []).filter(id => (colIndex.get(baseNodes.get(id)?.column) ?? 99) < c);
        const ba = na.length ? na.reduce((s, id) => s + (pos.get(id) ?? 0.5), 0) / na.length : (connected.has(a.id) ? 0.5 : 2 + nodeRank(a));
        const bb = nb.length ? nb.reduce((s, id) => s + (pos.get(id) ?? 0.5), 0) / nb.length : (connected.has(b.id) ? 0.5 : 2 + nodeRank(b));
        if (Math.abs(ba - bb) > 0.01) return ba - bb;
        return nodeRank(a) - nodeRank(b) || String(a.name).localeCompare(String(b.name));
      });
    }
    pos = orderMap();
    for (let c = activeCols.length - 2; c >= 1; c -= 1) {
      const col = activeCols[c];
      col.items.sort((a, b) => {
        const na = (outgoing.get(a.id) || []).filter(id => (colIndex.get(baseNodes.get(id)?.column) ?? -1) > c);
        const nb = (outgoing.get(b.id) || []).filter(id => (colIndex.get(baseNodes.get(id)?.column) ?? -1) > c);
        if (!na.length || !nb.length) return 0;
        const ba = na.reduce((s, id) => s + (pos.get(id) ?? 0.5), 0) / na.length;
        const bb = nb.reduce((s, id) => s + (pos.get(id) ?? 0.5), 0) / nb.length;
        return ba - bb;
      });
    }
  }

  // Geometry sizing.
  const padX = phone ? 14 : 12;
  const headerH = 38;
  const topPad = 24;
  const nodeH = 84;
  const nodeGapY = 18;
  const minCardW = 122, maxCardW = 190, minGap = 26;
  const cardWidth = count => (widthFloor - padX * 2 - (activeCols.length - 1) * minGap) / Math.max(1, count);
  const fitW = Math.floor(Math.min(maxCardW, Math.max(minCardW, cardWidth(activeCols.length))));
  const originW = phone ? Math.min(280, widthFloor - padX * 2) : fitW;
  const stageW = phone ? Math.min(320, widthFloor - padX * 2) : fitW;
  const subGapX = 12;

  const nodes = [];
  const nodeMap = new Map();
  const columns = [];
  let width, flowBottom;

  if (phone) {
    // Vertical stacked stage flow for narrow viewports.
    width = widthFloor;
    let cursorY = 16;
    for (const [ci, col] of activeCols.entries()) {
      const colW = col.id === 'origin' ? originW : stageW;
      const bandTop = cursorY;
      cursorY += 28;
      const perRow = Math.max(1, Math.floor((width - padX * 2 + subGapX) / (colW + subGapX)));
      col.items.forEach((item, idx) => {
        const row = Math.floor(idx / perRow), slot = idx % perRow;
        const rowCount = Math.min(perRow, col.items.length - row * perRow);
        const rowW = rowCount * colW + (rowCount - 1) * subGapX;
        const x = (width - rowW) / 2 + slot * (colW + subGapX);
        const y = cursorY + row * (nodeH + 14);
        const placed = { ...item, x: round1(x), y: round1(y), w: colW, h: nodeH, colIdx: ci, subCol: slot };
        nodes.push(placed);
        nodeMap.set(placed.id, placed);
      });
      const rows = Math.max(1, Math.ceil(col.items.length / perRow));
      cursorY += rows * nodeH + Math.max(0, rows - 1) * 14 + 18;
      columns.push({ id: col.id, name: col.name, x: padX, y: bandTop, w: width - padX * 2, h: cursorY - bandTop - 8, count: col.items.length });
    }
    flowBottom = cursorY;
  } else {
    // Multi-column stage architecture.
    let spare = widthFloor - padX * 2 - (activeCols.length - 1) * minGap - activeCols.length * fitW;
    for (const col of activeCols) {
      col.cardW = col.id === 'origin' ? originW : stageW;
      const split = col.id !== 'origin' && col.items.length > 6 && spare >= fitW + subGapX;
      if (split) spare -= fitW + subGapX;
      col.subCols = split ? 2 : 1;
      col.colW = col.subCols * col.cardW + (col.subCols - 1) * subGapX;
    }
    const sumColW = activeCols.reduce((s, c) => s + c.colW, 0);
    const neededW = padX * 2 + sumColW + Math.max(0, activeCols.length - 1) * minGap;
    width = Math.max(widthFloor, neededW);
    const colGap = activeCols.length > 1
      ? Math.min(72, (width - padX * 2 - sumColW) / (activeCols.length - 1))
      : 0;
    const usedW = sumColW + Math.max(0, activeCols.length - 1) * colGap;
    let cursorX = Math.max(padX, (width - usedW) / 2);

    const maxRows = Math.max(1, ...activeCols.map(c => Math.ceil(c.items.length / c.subCols)));
    const tallestStack = maxRows * nodeH + Math.max(0, maxRows - 1) * nodeGapY;
    const flowTop = topPad + headerH;
    const extraBreath = maxRows <= 3 ? 28 : 10;
    flowBottom = flowTop + tallestStack + extraBreath;

    for (const [ci, col] of activeCols.entries()) {
      const rows = Math.max(1, Math.ceil(col.items.length / col.subCols));
      const stackH = rows * nodeH + Math.max(0, rows - 1) * nodeGapY;
      // Bias slightly toward upper-third so Jay & top rows sit clearly above the fold.
      const startY = flowTop + Math.max(0, (flowBottom - flowTop - stackH) * 0.32);
      col.items.forEach((item, idx) => {
        const sub = idx % col.subCols;
        const row = Math.floor(idx / col.subCols);
        const x = cursorX + sub * (col.cardW + subGapX);
        const y = startY + row * (nodeH + nodeGapY);
        const placed = { ...item, x: round1(x), y: round1(y), w: col.cardW, h: nodeH, colIdx: ci, subCol: sub };
        nodes.push(placed);
        nodeMap.set(placed.id, placed);
      });
      columns.push({
        id: col.id, name: col.name, x: round1(cursorX), y: topPad, w: round1(col.colW),
        h: round1(flowBottom - topPad + 10), count: col.items.length,
      });
      cursorX += col.colW + colGap;
    }
  }

  // Place disconnected idle/benched pool below the main flow when dense (> 16 stations).
  let poolTop = null;
  let totalHeight = flowBottom + 24;
  if (poolNodesList.length) {
    poolNodesList.sort((a, b) => nodeRank(a) - nodeRank(b) || String(a.name).localeCompare(String(b.name)));
    poolTop = Math.round(flowBottom + 26);
    const poolCardW = phone ? Math.min(280, width - padX * 2) : 142;
    const poolCardH = 44;
    const poolGap = 10;
    const perRow = Math.max(1, Math.floor((width - padX * 2 + poolGap) / (poolCardW + poolGap)));
    const rowW = Math.min(perRow, poolNodesList.length) * poolCardW + Math.max(0, Math.min(perRow, poolNodesList.length) - 1) * poolGap;
    const startX = Math.max(padX, (width - rowW) / 2);
    poolNodesList.forEach((item, idx) => {
      const r = Math.floor(idx / perRow), c = idx % perRow;
      const x = startX + c * (poolCardW + poolGap);
      const y = poolTop + 26 + r * (poolCardH + poolGap);
      const placed = { ...item, x: round1(x), y: round1(y), w: poolCardW, h: poolCardH, pooled: true, colIdx: -1 };
      nodes.push(placed);
      nodeMap.set(placed.id, placed);
    });
    const poolRows = Math.ceil(poolNodesList.length / perRow);
    totalHeight = poolTop + 26 + poolRows * poolCardH + Math.max(0, poolRows - 1) * poolGap + 24;
  }

  // Edge routing with port distribution & obstacle-free corridors.
  const outPorts = new Map(), inPorts = new Map();
  for (const e of visibleEdges) {
    (outPorts.get(e.from) || outPorts.set(e.from, []).get(e.from)).push(e);
    (inPorts.get(e.to) || inPorts.set(e.to, []).get(e.to)).push(e);
  }
  const sortPorts = (map, otherKey) => {
    for (const [id, listForNode] of map) {
      listForNode.sort((a, b) => {
        const na = nodeMap.get(a[otherKey]), nb = nodeMap.get(b[otherKey]);
        return ((na?.y ?? 0) - (nb?.y ?? 0)) || String(a.key).localeCompare(String(b.key));
      });
    }
  };
  sortPorts(outPorts, 'to');
  sortPorts(inPorts, 'from');

  const portY = (node, listForNode, edge) => {
    const idx = listForNode.indexOf(edge), n = listForNode.length;
    if (n <= 1) return node.y + node.h / 2;
    const span = Math.min(node.h - 18, (n - 1) * 10);
    return node.y + node.h / 2 - span / 2 + (idx / Math.max(1, n - 1)) * span;
  };

  const flowRects = nodes.filter(n => !n.pooled);
  const hitsRect = (x1, x2, y, pad = 6, ignoreA = null, ignoreB = null) => {
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    return flowRects.some(r => r !== ignoreA && r !== ignoreB && r.x < maxX && r.x + r.w > minX && y >= r.y - pad && y <= r.y + r.h + pad);
  };

  // Collect candidate Y corridors from top, bottom, and gaps between nodes.
  const minFlowY = Math.min(...flowRects.map(r => r.y), topPad + headerH);
  const maxFlowY = Math.max(...flowRects.map(r => r.y + r.h), flowBottom);
  const candidateLanes = [];
  for (let k = 0; k < 5; k += 1) candidateLanes.push(minFlowY - 14 - k * 12);
  for (let k = 0; k < 5; k += 1) candidateLanes.push(maxFlowY + 14 + k * 12);
  const yEdges = [...new Set(flowRects.flatMap(r => [r.y, r.y + r.h]))].sort((a, b) => a - b);
  for (let i = 0; i < yEdges.length - 1; i += 1) {
    if (yEdges[i + 1] - yEdges[i] >= 14) candidateLanes.push((yEdges[i] + yEdges[i + 1]) / 2);
  }
  const laneUses = new Map();
  const pairOffset = new Map();
  let minYSeen = 8, maxYSeen = totalHeight;

  const edges = visibleEdges.map(e => {
    const a = nodeMap.get(e.from), b = nodeMap.get(e.to);
    const y1 = round1(portY(a, outPorts.get(e.from) || [e], e));
    const y2 = round1(portY(b, inPorts.get(e.to) || [e], e));
    const pairKey = [e.from, e.to].sort().join('<>');
    const pIdx = pairOffset.get(pairKey) || 0;
    pairOffset.set(pairKey, pIdx + 1);
    const bowBias = pIdx === 0 ? 0 : (pIdx % 2 ? 1 : -1) * Math.ceil(pIdx / 2) * 16;

    let d, labelX, labelY;
    if (phone) {
      const sideX = (a.colIdx <= b.colIdx ? a.x + a.w : a.x);
      const x1 = round1(a.x + a.w), x2 = round1(b.x);
      if (Math.abs(a.y - b.y) < 4) {
        const cx = round1((a.x + a.w / 2 + b.x + b.w / 2) / 2);
        const arcY = round1(a.y - 16 - pIdx * 10);
        d = `M${round1(a.x + a.w / 2)} ${a.y}Q${cx} ${arcY} ${round1(b.x + b.w / 2)} ${b.y}`;
        labelX = cx; labelY = arcY;
      } else {
        const laneX = round1(Math.min(width - 10, sideX + 18 + pIdx * 10));
        d = `M${x1} ${y1}C${laneX} ${y1} ${laneX} ${y2} ${x2 === x1 ? x1 : b.x + b.w} ${y2}`;
        labelX = laneX; labelY = round1((y1 + y2) / 2);
      }
    } else if (a.colIdx === b.colIdx) {
      // Same-column connection: smooth loop on the right gutter of that column.
      const x1 = round1(a.x + a.w), x2 = round1(b.x + b.w);
      const loopX = round1(Math.max(x1, x2) + 24 + pIdx * 14);
      d = `M${x1} ${y1}C${loopX} ${y1} ${loopX} ${y2} ${x2} ${y2}`;
      labelX = round1(0.125 * x1 + 0.75 * loopX + 0.125 * x2);
      labelY = round1((y1 + y2) / 2);
    } else if (b.colIdx === a.colIdx + 1 && !e.sentBack) {
      // Adjacent forward stage: direct S-curve from right port to left port.
      const x1 = round1(a.x + a.w), x2 = round1(b.x);
      const dx = Math.max(24, x2 - x1);
      const cy1 = round1(y1 + bowBias), cy2 = round1(y2 + bowBias);
      const cx1 = round1(x1 + dx * 0.48), cx2 = round1(x2 - dx * 0.48);
      d = `M${x1} ${y1}C${cx1} ${cy1} ${cx2} ${cy2} ${x2} ${y2}`;
      labelX = round1((x1 + x2) / 2);
      labelY = round1(0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2);
    } else if (b.colIdx === a.colIdx - 1 && !e.sentBack) {
      // Adjacent backward stage (non-sentBack message): crisp S-curve across the shared gutter.
      const x1 = round1(a.x), x2 = round1(b.x + b.w);
      const dx = Math.max(24, x1 - x2);
      const cy1 = round1(y1 + bowBias), cy2 = round1(y2 + bowBias);
      const cx1 = round1(x1 - dx * 0.48), cx2 = round1(x2 + dx * 0.48);
      d = `M${x1} ${y1}C${cx1} ${cy1} ${cx2} ${cy2} ${x2} ${y2}`;
      labelX = round1((x1 + x2) / 2);
      labelY = round1(0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2);
    } else {
      // Multi-column skip, or sent-back rework arc: exit sideways into empty gutter, glide along clear corridor, enter horizontally.
      const forward = b.colIdx > a.colIdx;
      const x1 = round1(forward ? a.x + a.w : a.x);
      const x2 = round1(forward ? b.x : b.x + b.w);
      const gx1 = round1(forward ? x1 + 18 : x1 - 18);
      const gx2 = round1(forward ? x2 - 18 : x2 + 18);
      const midY = (y1 + y2) / 2;
      const preferTop = e.sentBack || !forward;
      const outerOnly = !forward || e.sentBack;
      const poolLanes = outerOnly ? candidateLanes.filter(l => l < minFlowY || l > maxFlowY) : candidateLanes;

      let bestLane = poolLanes[0] ?? minFlowY - 18, bestScore = Infinity;
      for (const rawLane of poolLanes) {
        const used = laneUses.get(Math.round(rawLane)) || 0;
        const lane = rawLane + (rawLane < minFlowY ? -used * 11 : rawLane > maxFlowY ? used * 11 : (used % 2 ? 1 : -1) * Math.ceil(used / 2) * 6);
        if (hitsRect(gx1, gx2, lane, 8, a, b)) continue;
        const topBonus = preferTop && lane < minFlowY ? -80 : 0;
        const score = Math.abs(lane - midY) + used * 34 + topBonus + (lane < 12 ? 600 : 0);
        if (score < bestScore) { bestScore = score; bestLane = lane; }
      }
      const keyInt = Math.round(bestLane);
      laneUses.set(keyInt, (laneUses.get(keyInt) || 0) + 1);
      const laneY = round1(bestLane);
      minYSeen = Math.min(minYSeen, laneY - 12);
      maxYSeen = Math.max(maxYSeen, laneY + 12);

      const dir1 = forward ? 1 : -1;
      const corner1 = round1(gx1 + dir1 * 12);
      const corner2 = round1(gx2 - dir1 * 12);
      const dy1 = Math.abs(laneY - y1), dy2 = Math.abs(laneY - y2);
      if (dy1 < 10 && dy2 < 10 && Math.abs(gx2 - gx1) > 40) {
        d = `M${x1} ${y1}C${gx1} ${y1} ${gx1} ${laneY} ${corner1} ${laneY}L${corner2} ${laneY}C${gx2} ${laneY} ${gx2} ${y2} ${x2} ${y2}`;
      } else {
        const vIn1 = round1(y1 + Math.sign(laneY - y1 || -1) * Math.min(12, dy1 * 0.45));
        const vOut1 = round1(laneY - Math.sign(laneY - y1 || -1) * Math.min(12, dy1 * 0.45));
        const vIn2 = round1(laneY + Math.sign(y2 - laneY || 1) * Math.min(12, dy2 * 0.45));
        const vOut2 = round1(y2 - Math.sign(y2 - laneY || 1) * Math.min(12, dy2 * 0.45));
        d = `M${x1} ${y1}Q${gx1} ${y1} ${gx1} ${vIn1}L${gx1} ${vOut1}Q${gx1} ${laneY} ${corner1} ${laneY}`
          + `L${corner2} ${laneY}Q${gx2} ${laneY} ${gx2} ${vIn2}L${gx2} ${vOut2}Q${gx2} ${y2} ${x2} ${y2}`;
      }
      labelX = round1((gx1 + gx2) / 2);
      labelY = laneY;
    }
    return { ...e, d, labelX, labelY };
  });

  // Shift downward if upper arcs needed negative Y space so nothing clips at top edge.
  const shiftY = minYSeen < 10 ? Math.ceil(10 - minYSeen) : 0;
  if (shiftY > 0) {
    for (const n of nodes) n.y = round1(n.y + shiftY);
    for (const c of columns) c.y = round1(c.y + shiftY);
    if (poolTop !== null) poolTop += shiftY;
    for (const e of edges) {
      e.labelY = round1(e.labelY + shiftY);
      e.d = e.d.replace(/([MCLQ])([-\d.]+)\s+([-\d.]+)(?:\s+([-\d.]+)\s+([-\d.]+))?(?:\s+([-\d.]+)\s+([-\d.]+))?/g,
        (_, cmd, x1, y1, x2, y2, x3, y3) => {
          const pts = [`${x1} ${round1(Number(y1) + shiftY)}`];
          if (x2 !== undefined) pts.push(`${x2} ${round1(Number(y2) + shiftY)}`);
          if (x3 !== undefined) pts.push(`${x3} ${round1(Number(y3) + shiftY)}`);
          return `${cmd}${pts.join(' ')}`;
        });
    }
    totalHeight += shiftY;
  }
  const height = Math.max(heightFloor, Math.ceil(Math.max(totalHeight, maxYSeen + shiftY + 18)));

  // Active ticket summaries for quick ticket-path highlighting.
  const ticketSummaries = (tickets || [])
    .filter(t => ['open', 'blocked'].includes(t.state) || list.some(s => s.seat && s.ticket === String(t.id)))
    .sort((a, b) => Number(b.state === 'blocked') - Number(a.state === 'blocked') || Number(['open', 'blocked'].includes(b.state)) - Number(['open', 'blocked'].includes(a.state)) || ms(b.hops?.at(-1)?.started || 0) - ms(a.hops?.at(-1)?.started || 0))
    .map(t => ({
      id: String(t.id),
      workspace: t.workspace || 'Unknown project',
      request: firstLine(t.request || t.id),
      state: t.state,
      stage: t.stage || t.hops?.at(-1)?.stage || '',
      error: t.error ? firstLine(t.error) : '',
      currentAgent: t.hops?.at(-1)?.agent || null,
    }));

  return {
    nodes, edges, columns, tickets: ticketSummaries,
    width: Math.round(width), height,
    poolTop, poolCount: poolNodesList.length,
    phone,
  };
}

/**
 * Pure data model for the Pipelines lens: ticket hop sequences, send-back loops,
 * unattached active agents, and recent direct messages.
 */
export function pipelineModel(list = [], tickets = [], links = [], detailLinks = [], now = Date.now()) {
  const byId = new Map(list.map(s => [s.id, s]));
  const seatFor = (ticketId, agent) => list.find(s => s.seat && s.ticket === String(ticketId) && s.name === agent) || byId.get(agent) || null;
  const linkBy = new Map();
  for (const l of detailLinks || links) {
    if (l.kind === 'ticket' && l.ticket) {
      linkBy.set(`${l.ticket}:${l.agentFrom || l.from}>${l.agentTo || l.to}`, l);
      linkBy.set(`${l.ticket}:${l.from}>${l.to}`, l);
    }
  }

  const visibleTickets = (tickets || [])
    .filter(t => ['open', 'blocked'].includes(t.state) || list.some(s => s.seat && s.ticket === String(t.id)))
    .sort((a, b) => Number(b.state === 'blocked') - Number(a.state === 'blocked')
      || Number(['open', 'blocked'].includes(b.state)) - Number(['open', 'blocked'].includes(a.state))
      || ms(b.hops?.at(-1)?.started || 0) - ms(a.hops?.at(-1)?.started || 0));

  const onTicketIds = new Set();
  const tracks = visibleTickets.map(t => {
    const sender = t.from || HUMAN;
    const hops = t.hops || [];
    const steps = [{
      id: sender === HUMAN || !byId.has(sender) ? HUMAN : sender,
      rawId: sender,
      name: sender === HUMAN ? HUMAN_NAME : (ORIGIN_LABELS[sender]?.name || sender),
      job: sender === HUMAN ? null : (ORIGIN_LABELS[sender]?.job || byId.get(sender)?.job || null),
      stage: 'origin',
      col: 'origin',
      state: 'done',
      human: sender === HUMAN || sender === 'claude-code-jay-session',
      at: ms(hops[0]?.started || t.created_at || 0),
    }];
    const seen = new Map([[sender, 0]]);
    let prevRaw = sender;
    let prevId = steps[0].id;
    for (let i = 0; i < hops.length; i += 1) {
      const hop = hops[i];
      const station = seatFor(t.id, hop.agent);
      const id = station?.id || hop.agent;
      if (station) onTicketIds.add(station.id);
      onTicketIds.add(hop.agent);
      const sentBack = seen.has(hop.agent);
      const isLast = i === hops.length - 1;
      const isRunning = isLast && t.state === 'open' && hop.state === 'running';
      const isBlocked = isLast && t.state === 'blocked';
      const link = linkBy.get(`${t.id}:${prevRaw}>${hop.agent}`) || linkBy.get(`${t.id}:${prevId}>${id}`) || null;
      steps.push({
        id,
        rawId: hop.agent,
        name: station?.name || hop.agent,
        job: station?.job || jobOf(hop.agent),
        stage: hop.stage || t.stage || '',
        col: STAGE_TO_COL[String(hop.stage || '').toLowerCase()] || station?.column || 'support',
        state: isBlocked ? 'blocked' : isRunning ? 'working' : hop.state || 'done',
        working: isRunning,
        blocked: isBlocked,
        sentBack,
        returnFromIdx: sentBack ? seen.get(hop.agent) : null,
        handoffKey: link?.key || (i === 0 ? `${HUMAN}>${id}>ticket>${t.id}` : null),
        at: ms(hop.started || 0),
        model: hop.model || station?.model || null,
        station,
      });
      seen.set(hop.agent, steps.length - 1);
      prevRaw = hop.agent;
      prevId = id;
    }
    const lastAt = ms(hops.at(-1)?.started || t.updated_at || 0);
    return {
      id: String(t.id),
      workspace: t.workspace || 'Unknown project',
      request: String(t.request || t.id),
      state: t.state,
      stage: t.stage || hops.at(-1)?.stage || '',
      error: t.error ? String(t.error) : '',
      lastAt,
      age: lastAt ? ago(lastAt, now) : '',
      steps,
    };
  });

  const unattached = list.filter(s => !s.seat && !onTicketIds.has(s.id) && (s.working || isTrouble(s.state)));
  const directMessages = links
    .filter(l => l.kind === 'message')
    .sort((a, b) => b.at - a.at)
    .map(l => ({
      ...l,
      fromName: l.from === HUMAN ? HUMAN_NAME : (byId.get(l.from)?.name || ORIGIN_LABELS[l.from]?.name || l.from),
      toName: l.to === HUMAN ? HUMAN_NAME : (byId.get(l.to)?.name || ORIGIN_LABELS[l.to]?.name || l.to),
      age: l.at ? ago(l.at, now) : '',
    }));

  return { tracks, unattached, directMessages };
}
