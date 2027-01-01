import { SOURCES, connectionText, h, load } from './controller-api.js';
import * as A from './controller-actions.js';
import { createAssistant, renderInspectorMessages } from './controller-assistant.js';
import { ask } from './controller-dialog.js';
import { flows as circleFlows } from './circles-data.js';
import { renderCircles, updateCircleClocks } from './controller-circles.js';
import { COLUMNS, COMM_COLORS, HEALTH, HUMAN, HUMAN_NAME, STAGE_COLORS, active, ago, circleLayout, compact, constellationLayout, fixHint, incidents, lines, moves, needs, parseInboxItem, pipelineModel, stations, until } from './controller-map.js';
const $ = id => document.getElementById(id);
const clock = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
let SAMPLE = new URLSearchParams(location.search).has('sample');
const DAY_MS = 24 * 3600_000;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const VIEWS = ['board', 'topology', 'activity'];
const HELM_BASE = 'http://127.0.0.1:8840/#s=';
let inspectorTab = localStorage.getItem('fleet-controller-inspector-tab') === 'session' ? 'session' : 'overview';
const inspectorSessions = new Map();
const inspectorDrafts = new Map(), inspectorSendErrors = new Map(), inspectorSending = new Set();
const inspectorClearDrafts = new Set();
let restoreInspectorDraftFocus = false;
const initials = name => (name.split(/[-_. ]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2) || '?').toUpperCase().padEnd(2, name[1]?.toUpperCase() || '');
const COLORS = { pm: '#7c3aed', be: '#0369a1', pe: '#0369a1', sr: '#4338ca', fe: '#b45309', devops: '#0e7490', pt: '#15803d', qa: '#15803d', po: '#be185d' };
const colorOf = role => COLORS[role] || '#475569';
const shortDir = dir => (dir ? String(dir).split(/[\\/]/).filter(Boolean).pop() || '' : '');
const validAt = t => (typeof t === 'number' && Number.isFinite(t) && t > 0 && Math.abs(t) <= 8.64e15 ? t : null);
const SHOW_FILTERS = ['working', 'active', 'project', 'ateam', 'all'];
const savedShow = localStorage.getItem('fleet-controller-agent-filter');
const savedProject = localStorage.getItem('fleet-controller-agent-project');

/** What each button is called, its key, and its group in the dock. `DO` below says what it does. */
const ACTIONS = [
  { group: 'Quick ask', id: 'status', label: 'Status?', k: 'S' }, { group: 'Quick ask', id: 'eta', label: 'ETA?', k: 'E' },
  { group: 'Quick ask', id: 'next', label: 'Next?', k: 'N' }, { group: 'Quick ask', id: 'stuck', label: 'Blocked?', k: 'B' },
  { group: 'Interact', id: 'message', label: 'Message', k: 'M' }, { group: 'Interact', id: 'help', label: 'Get help', k: 'H' },
  { group: 'Interact', id: 'context', label: 'Add context', k: 'A' }, { group: 'Interact', id: 'model', label: 'Swap model', k: 'W' },
  { group: 'Lifecycle', id: 'start', label: 'Start', k: 'G', cls: 'start' }, { group: 'Lifecycle', id: 'stop', label: 'Stop', k: 'X', cls: 'stop' },
  { group: 'Lifecycle', id: 'clear', label: 'Clear', k: 'C' }, { group: 'Lifecycle', id: 'bench', label: 'Bench', k: 'O' },
];
const PAD = ACTIONS.filter(a => a.group === 'Quick ask');

/** Pictures that loaded. One that is missing keeps the agent's initials, and is asked for once. */
const pictures = new Map();
function picture(url) {
  if (url && !pictures.has(url)) {
    pictures.set(url, false);
    if (typeof Image === 'function') {
      const img = new Image();
      img.onload = () => { pictures.set(url, true); if (view) draw(); };
      img.onerror = () => { pictures.set(url, false); };
      img.src = url;
    }
  }
  return pictures.get(url) || false;
}

/** Per agent: its last reply, the light on each of its buttons, live SSE trace, and cached session checks. */
const answers = new Map(), lights = new Map(), did = [];
const dismissed = new Set(JSON.parse(localStorage.getItem('dismissed') || '[]'));
const liveActivity = {}, liveTrace = {}, liveSessionErrors = {}, liveSessionDetails = {}, queuedCounts = {}, queuedItems = {};
const toolNames = new Map(), checkedMsgs = new Map(), checkedInboxes = new Map();
let data = {}, errors = [], selected = null, view = null, seen = null, sseSource = null, sseHead = 0, drawTimer = null, handoffDetail = null, handoffMoveId = null, handoffFocus = null, handoffFocusKey = null, expandedHandoff = null;
const handoffMessages = new Map(), resolvingHandoffs = new Set(), resolvedHandoffIds = new Set();
let controllerMeta = { readOnly: false };
let sampleConvos = () => [];
let page = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'board';
const savedTopoLayout = localStorage.getItem('fleet-controller-topo-layout-v2');
let topoLayout = savedTopoLayout === null ? 'circles' : (['circles', 'map', 'pipelines', 'constellation'].includes(savedTopoLayout) ? savedTopoLayout : 'circles');
let topoZoom = 'fit';
let topoFocusTicket = null;
let topoPanStart = null, topoPanMoved = false;
let topoMeta = { nodes: new Map(), edges: new Map(), adj: new Map(), ticketEdges: new Map() };
let topoHoverTimer = null, topoHideTimer = null, topoHoverSuppress = false, topoActiveHover = null;
const filter = {
  show: SHOW_FILTERS.includes(savedShow) ? savedShow : 'active',
  project: savedProject || '',
  topo: 'all',
  act: 'all',
};

const assistant = createAssistant({
  getRoot: () => $('assistant-panel'),
  getHeaderButton: () => $('open-assistant'),
  getUnreadBadge: () => $('assistant-unread'),
  getShell: () => document.querySelector('.shell'),
  getStations: () => view?.all || [],
  getContext: () => data.context || [],
  getPermissions: () => view?.d?.permissions || [],
  contextReadFailed: () => errors.includes('context'),
  isSample: () => SAMPLE,
  isReadOnly: () => controllerMeta.readOnly,
  sampleMessages: id => sampleConvos(id),
  onToast: msg => say(msg),
  onAfterMutate: () => { if (!SAMPLE) refresh(); else draw(); },
  onPermissionResolved: id => {
    if (Array.isArray(data.permissions)) data.permissions = data.permissions.filter(p => p.id !== id);
    if (view?.d) view.d.permissions = data.permissions;
    draw();
  },
  colorOf,
  pictureOf: picture,
});

/** Replace an element's content only when it changed, keeping scroll and keyboard focus. */
const drawn = new WeakMap();
function put(el, html) {
  if (drawn.get(el) === html) return;
  const focus = el.contains(document.activeElement) ? document.activeElement : null, key = focus?.id || focus?.dataset.focus, top = el.scrollTop;
  drawn.set(el, html);
  el.innerHTML = html;
  // The page's policy blocks style attributes, so sizes and colours are set from data here.
  for (const x of el.querySelectorAll('[data-width]')) x.style.width = `${x.dataset.width}%`;
  for (const x of el.querySelectorAll('[data-color]')) x.style.backgroundColor = x.dataset.color;
  for (const x of el.querySelectorAll('[data-text-color]')) x.style.color = x.dataset.textColor;
  for (const x of el.querySelectorAll('[data-stroke]')) x.style.stroke = x.dataset.stroke;
  for (const x of el.querySelectorAll('[data-line-color]')) x.style.borderTopColor = x.dataset.lineColor;
  for (const x of el.querySelectorAll('[data-fill]')) x.style.fill = x.dataset.fill;
  for (const x of el.querySelectorAll('[data-picture]')) x.style.backgroundImage = `url("${encodeURI(x.dataset.picture)}")`;
  el.scrollTop = top;
  if (key) (document.getElementById(key) || el.querySelector(`[data-focus="${CSS.escape(key)}"]`))?.focus({ preventScroll: true });
}

const used = s => (s.tokensKnown === false || s.tokens === null || s.tokens === undefined ? null : Math.round(s.tokens / (s.limit || 1) * 100));
/** The one thing wrong with an agent, or null. */
function condition(s) {
  if (['failed', 'down'].includes(s.state)) return { text: HEALTH[s.state], tone: 'crit' };
  if (['stuck', 'blocked'].includes(s.state)) return { text: HEALTH[s.state], tone: 'warn' };
  const pct = used(s);
  return pct !== null && pct >= 100 ? { text: 'Context full', tone: 'crit' } : null;
}
const running = s => (s.working ? 'Working' : s.state === 'benched' ? 'Benched' : 'Idle');
/** An agent's state in words, for screen readers: "Working, Blocked" when it is both. */
const spoken = s => [s.working && 'Working', condition(s)?.text, s.issue?.text].filter(Boolean).join(', ') || running(s);
/** The stop sign of a blocked agent, 14 by 14. */
const STOP_SIGN = '<path class="stop-sign" d="M4.1 0h5.8L14 4.1v5.8L9.9 14H4.1L0 9.9V4.1z"/><path class="stop-bar" d="M3 5.6h8v2.8H3z"/>';
const pills = s => {
  const c = condition(s);
  const mark = s.blocked ? `<svg class="stop-icon" viewBox="0 0 14 14" aria-hidden="true">${STOP_SIGN}</svg>` : `<span class="dot ${c?.tone}"></span>`;
  return `<span class="pill ${s.working ? 'info' : 'neutral'}">${running(s)}</span>${c ? `<span class="pill ${c.tone}">${mark}${c.text}</span>` : s.state === 'benched' ? '' : '<span class="pill ok">Healthy</span>'}`;
};
const bar = pct => (pct === null
  ? '<div class="bar-track unknown" title="Context token count not yet known"><div class="bar-cap" title="The limit"></div></div>'
  : `<div class="bar-track"><div class="bar-fill" data-width="${Math.min(pct * 0.88, 100)}" data-color="${pct >= 100 ? '#ef4444' : pct >= 80 ? '#f59e0b' : '#6366f1'}"></div><div class="bar-cap" title="The limit"></div></div>`);
const face = (s, cls) => (picture(s.avatar) ? `<div class="${cls}" data-picture="${h(s.avatar)}"></div>` : `<div class="${cls}" data-color="${colorOf(s.role)}" aria-hidden="true">${h(initials(s.name))}</div>`);
const stationOf = id => view?.all.find(s => s.id === id);
const nameOf = id => (id === HUMAN ? HUMAN_NAME : stationOf(id)?.seat ? `${stationOf(id).name} · ${stationOf(id).workspace}` : id);
const jobFor = id => (id === HUMAN ? null : stationOf(id)?.job ?? null);
const labelOf = id => {
  if (id === HUMAN) return HUMAN_NAME;
  const job = jobFor(id);
  return job ? `${id} (${job})` : id;
};
const partyHtml = id => {
  const job = jobFor(id);
  return `<span class="party"><span class="party-name">${h(nameOf(id))}</span>${job ? ` <span class="party-job">${h(job)}</span>` : ''}</span>`;
};
const partyInline = id => {
  const job = jobFor(id);
  return job ? `<span class="agent-name-inline">${h(nameOf(id))}</span> <span class="agent-job-inline">${h(job)}</span>` : h(nameOf(id));
};
const kindOf = m => (m.kind === 'ticket' ? 'ticket' : 'msg');
const commColor = m => m.kind === 'ticket' ? COMM_COLORS.ticket : COMM_COLORS.message;
const modelOf = s => s.model.split('/').pop();
const chips = (name, options) => options.map(([id, label]) => `<button type="button" class="chip${filter[name] === id ? ' active' : ''}" id="${name}-${id}" data-filter="${name}" data-value="${id}" aria-pressed="${filter[name] === id}">${label}</button>`).join('');
const rememberAgentFilter = () => {
  localStorage.setItem('fleet-controller-agent-filter', filter.show);
  localStorage.setItem('fleet-controller-agent-project', filter.project);
};
function filterStations(mode, all, links, now, d, project = filter.project) {
  all = all.filter(s => !s.seat || s.working);
  if (mode === 'working') return all.filter(s => s.working);
  if (mode === 'active') return active(all, links, now);
  if (mode === 'all') return all;
  if (mode === 'project') {
    if (!project) return [];
    const ids = new Set();
    for (const ticket of d.tickets || []) {
      if (!['open', 'blocked'].includes(ticket.state) || ticket.workspace !== project) continue;
      for (const hop of ticket.hops || []) if (all.some(s => s.id === hop.agent)) ids.add(hop.agent);
      const seat = all.find(s => s.seat && s.ticket === ticket.id);
      if (seat) ids.add(seat.id);
    }
    return all.filter(s => ids.has(s.id));
  }
  if (mode === 'ateam') {
    if (!SAMPLE && d.aTeamAvailable === false) return [];
    const members = new Set((d.aTeam || []).map(m => typeof m === 'string' ? m : m?.agent || m?.name || m?.member)
      .filter(name => name && name !== HUMAN && name !== HUMAN_NAME && String(name).toLowerCase() !== 'jay'));
    return all.filter(s => !s.seat && members.has(s.id));
  }
  return [];
}
function agentFilterControls(prefix, all, links, now, d) {
  const counts = Object.fromEntries(SHOW_FILTERS.map(mode => [mode, filterStations(mode, all, links, now, d).length]));
  const unavailable = !SAMPLE && d.aTeamAvailable === false;
  const labels = {
    working: `Working now <span class="filter-count">${counts.working}</span>`,
    active: `Active today <span class="filter-count">${counts.active}</span>`,
    project: `This project <span class="filter-count">${counts.project}</span>`,
    ateam: unavailable ? '<span>A-TEAM unavailable</span><span class="filter-count">—</span>' : `A-TEAM <span class="filter-count">${counts.ateam}</span>`,
    all: `Everyone <span class="filter-count">${counts.all}</span>`,
  };
  const buttons = SHOW_FILTERS.map(mode => `<button type="button" class="chip${filter.show === mode ? ' active' : ''}" id="${prefix}-filter-${mode}" data-filter="show" data-value="${mode}" aria-pressed="${filter.show === mode}"${mode === 'ateam' && unavailable ? ' disabled title="A-TEAM roster could not be loaded"' : ''}>${labels[mode]}</button>`).join('');
  const workspaces = [...new Set((d.workspaces || []).map(w => typeof w === 'string' ? w : w?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const options = [`<option value="">Choose a project</option>`, ...workspaces.map(name => `<option value="${h(name)}"${filter.project === name ? ' selected' : ''}>${h(name)}</option>`)].join('');
  return `<div class="agent-filter-controls"><div class="chip-row">${buttons}</div><label class="project-picker" for="${prefix}-project"><span>Project</span><select id="${prefix}-project" data-project-filter>${options}</select></label></div>`;
}

/** Build effective data snapshot combining polled data with live SSE & message telemetry. */
function effectiveData() {
  return {
    ...data,
    liveActivity: { ...liveActivity, ...(data.liveActivity || {}) },
    sessionErrors: { ...liveSessionErrors, ...(data.sessionErrors || {}) },
    sessionDetails: { ...liveSessionDetails, ...(data.sessionDetails || {}) },
    queuedCounts: { ...queuedCounts, ...(data.queuedCounts || {}) },
  };
}

function sortNewestFirst(list) {
  return [...list].sort((a, b) => {
    const ta = validAt(a.at), tb = validAt(b.at);
    if (ta !== null && tb !== null) return tb - ta;
    return 0;
  });
}

/** What needs a person, then agents in trouble, moving old or overflow messages to Inbox history. */
function queue(d, now) {
  const wait = needs(d).filter(n => !dismissed.has(n.id));
  const urgentWait = wait.filter(n => n.kind !== 'Inbox' && n.kind !== 'Alert' && (n.kind === 'Approval' || n.kind === 'Blocked' || validAt(n.at) === null || now - n.at <= 2 * DAY_MS));
  const inboxWait = sortNewestFirst(wait.filter(n => n.kind === 'Inbox' || n.kind === 'Alert'));
  const isOld = n => { const t = validAt(n.at); return t !== null && now - t > DAY_MS; };
  const recentInbox = inboxWait.filter(n => !isOld(n));
  const oldInbox = inboxWait.filter(isOld);
  let shownInbox = recentInbox;
  if (recentInbox.length > 6) {
    const alerts = recentInbox.filter(n => n.kind === 'Alert').slice(0, 2);
    const mails = recentInbox.filter(n => n.kind === 'Inbox').slice(0, 4 - alerts.length);
    const keep = new Set([...alerts, ...mails]);
    shownInbox = recentInbox.filter(n => keep.has(n));
  }
  const hiddenInbox = inboxWait.filter(n => !shownInbox.includes(n));
  const shownWait = [...urgentWait, ...shownInbox];
  const listed = new Set(shownWait.filter(n => n.kind === 'Blocked').map(n => n.agent));
  const trouble = view.all.filter(s => condition(s) && !listed.has(s.id)).sort((a, b) => (condition(a).tone === 'crit' ? 0 : 1) - (condition(b).tone === 'crit' ? 0 : 1));
  const escalated = (d.handshakes || [])
    .filter(m => m.state === 'escalated' && !dismissed.has(m.msg_id) && now - (typeof m.created_at === 'number' ? m.created_at : Date.parse(m.created_at) || 0) < DAY_MS)
    .filter(m => m.detail && m.detail !== 'admitted')
    .slice(0, 4);
  const items = [
    ...shownWait.map(n => {
      const isMail = n.kind === 'Inbox' || n.kind === 'Alert';
      const subject = n.kind === 'Alert' ? n.aboutAgent : (isMail ? null : n.agent);
      return {
        need: n.id,
        agent: n.agent,
        at: n.at || 0,
        tone: n.kind === 'Undelivered' || n.kind === 'Alert' ? 'crit' : 'warn',
        who: isMail ? (n.sender || 'Inbox') : n.kind,
        whoJob: isMail && n.sender ? jobFor(n.sender) : null,
        subject,
        subjectJob: subject ? jobFor(subject) : null,
        reason: n.text,
      };
    }),
    ...trouble.map(s => {
      const pct = used(s);
      return {
        agent: s.id,
        at: s.issue?.at || 0,
        tone: condition(s).tone,
        who: s.name,
        whoJob: s.job,
        subject: null,
        subjectJob: null,
        reason: s.issue?.text || (condition(s).text === 'Context full' ? `${pct}% context` : condition(s).text),
      };
    }),
    ...escalated.map(m => ({
      agent: m.recipient,
      at: typeof m.created_at === 'number' ? m.created_at : Date.parse(m.created_at) || 0,
      tone: 'warn',
      who: 'Escalated',
      whoJob: null,
      subject: m.recipient,
      subjectJob: jobFor(m.recipient),
      reason: m.detail,
    })),
  ];
  return { items, hiddenInbox, oldCount: oldInbox.length, totalInbox: inboxWait.length };
}

function isoTime(at) {
  if (at === null || at === undefined || at === '' || typeof at === 'boolean') return null;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function drawTriage(d, now) {
  const { items: list, hiddenInbox, oldCount, totalInbox } = queue(d, now);
  const heading = `Needs ${HUMAN_NAME}`;
  $('triage').setAttribute('aria-label', heading);
  document.title = list.length ? `(${list.length}) Fleet Controller` : 'Fleet Controller';
  const histTip = oldCount ? `View all ${totalInbox} inbox messages (${oldCount} older than 24h)` : `View all ${totalInbox} inbox messages`;
  const drawerBtn = hiddenInbox.length
    ? `<button type="button" class="triage-chip neutral" id="open-inbox-history" title="${h(histTip)}"><span class="triage-who">Inbox history</span><span class="count-pill">${totalInbox}</span></button>`
    : '';
  put($('triage'), `<h2 class="triage-label">${h(heading)} <span class="count-pill">${list.length}</span></h2>${list.map(c => {
    const iso = c.at ? isoTime(c.at) : null;
    const tip = c.subject ? `${labelOf(c.subject)}: ${c.reason}` : c.reason;
    return `<button type="button" class="triage-chip ${c.tone}${!c.need && c.agent === selected ? ' selected' : ''}" data-focus="chip-${h(c.need || c.agent)}" ${c.need ? `data-need="${h(c.need)}"` : `data-agent="${h(c.agent)}"`} title="${h(tip)}"><span class="dot ${c.tone}"></span><span class="triage-who">${h(c.who)}</span>${c.whoJob ? ` <span class="triage-job">${h(c.whoJob)}</span>` : ''}${c.subject ? `<span class="triage-subject"><span class="triage-agent">${h(c.subject)}</span>${c.subjectJob ? ` <span class="triage-job">${h(c.subjectJob)}</span>` : ''}</span>` : ''}${iso ? `<time class="triage-time" datetime="${h(iso)}">${h(ago(c.at, now))}</time>` : ''}<span class="reason">${h(c.reason)}</span></button>`;
  }).join('') || '<span class="triage-none">Nothing is waiting for you.</span>'}${drawerBtn}<span class="triage-hint">Step through agents with <kbd>J</kbd> <kbd>K</kbd></span>`);
}

function drawQuotaStrip(d) {
  const el = $('quota-strip');
  if (!el) return;
  const lims = d.limits || [], warns = d.limitsWarnings || [], errs = d.limitsErrors || [];
  if (!lims.length && !errs.length) { el.hidden = true; return; }
  el.hidden = false;
  const openai = lims.find(x => x.provider === 'openai' && x.window === '5h');
  const gem = lims.find(x => x.provider === 'antigravity' && x.group === 'Gemini Models' && x.window === '5h');
  const claudeGrp = lims.find(x => x.provider === 'antigravity' && x.group && x.group !== 'Gemini Models' && x.window === '5h' && x.used_percent >= 80);
  const deep = lims.find(x => x.provider === 'deepseek' && x.window === 'balance');
  const parts = [
    openai ? `<span class="q-item${openai.used_percent >= 80 ? ' warn' : ''}">OpenAI ${h(openai.used_percent)}%</span>` : '',
    gem ? `<span class="q-item${gem.used_percent >= 80 ? ' warn' : ''}">Gemini ${h(gem.used_percent)}%</span>` : '',
    claudeGrp ? `<span class="q-item warn">${h(claudeGrp.group)} ${h(claudeGrp.used_percent)}%</span>` : '',
    deep && deep.balance != null ? `<span class="q-item">DeepSeek $${h(Number(deep.balance).toFixed(2))}</span>` : '',
    errs.length ? `<span class="q-item crit">${h(errs[0].provider)} limits err</span>` : '',
  ].filter(Boolean);
  el.innerHTML = parts.join('<span class="q-sep" aria-hidden="true">·</span>') || `${warns.length} quota alerts`;
}

function card(s, near, now) {
  const pct = used(s), last = view.list.find(m => m.to === s.id), out = view.list.find(m => m.from === s.id), c = condition(s);
  const actAge = s.activityAt || s.lastAt;
  const extraBadges = [
    s.activeCount > 1 ? `<span class="pill info mono">${s.activeCount} active</span>` : '',
    s.queuedCount > 0 ? `<span class="pill warn mono">${s.queuedCount} queued</span>` : '',
  ].filter(Boolean).join('');
  const body = s.issue
    ? `<p class="card-issue"><span class="issue-tag">Error</span> ${h(s.issue.text)}</p>`
    : s.working && s.nowDoing
      ? `<p class="card-now"><span class="now-tag">${h(shortDir(s.nowDoing.cwd) || 'Now')}</span> ${h(s.nowDoing.label)}${s.nowDoing.at ? ` · ${h(ago(s.nowDoing.at, now))}` : ''}</p>`
      : `<p class="card-snippet">${h(last ? last.text : 'No hand-offs yet.')}</p>`;
  const ctxText = pct === null ? 'unknown' : `${pct}%${pct >= 100 ? ' · over limit' : ''}`;
  const spokenLabel = [s.name, s.job, s.seat ? (s.working ? 'Working' : 'Done') : spoken(s), s.seat ? `${s.workspace}, ${s.stage}, ${s.ticket}` : null, pct === null ? 'context unknown' : `${pct}% of context used`].filter(Boolean).join(', ');
  return `<article class="card${s.id === selected ? ' selected' : ''}${near.has(s.id) || c || s.working ? '' : ' dim'}${c?.tone === 'crit' ? ' is-crit' : ''}${s.working ? ' is-working' : ''}${s.blocked ? ' is-blocked' : ''}" role="button" tabindex="0" data-agent="${h(s.id)}" data-focus="card-${h(s.id)}" aria-pressed="${s.id === selected}" aria-label="${h(spokenLabel)}">
    <div class="card-top"><div class="card-id">${face(s, 'avatar')}<div><div class="card-name-row"><span class="card-name" title="${h(s.name)}">${h(s.name)}</span>${s.job ? ` <span class="agent-job" title="${h(s.job)}">${h(s.job)}</span>` : ''}</div><div class="card-role">${h(modelOf(s))}</div></div></div></div>
    <div class="card-badges">${pills(s)}${extraBadges}<span class="age">${actAge ? h(ago(actAge, now)) : ''}</span>${s.ticket ? `<span class="pill neutral mono" title="${h(s.ticket)}">${h(s.ticket.slice(0, 16))}${s.ticket.length > 16 ? '…' : ''}</span>` : ''}</div>
    ${s.seat ? `<p class="card-seat-meta"><span>Project:</span> ${h(s.workspace)} · <span>Stage:</span> ${h(s.stage)}</p>` : ''}
    ${body}
    <div class="mini-ctx"><div class="mini-ctx-meta${pct !== null && pct >= 100 ? ' crit' : ''}"><span>Context</span><span>${ctxText}</span></div>${bar(pct)}</div>
    <div class="card-links"><span title="${last ? h(labelOf(last.from)) : ''}">${last ? `← ${partyInline(last.from)}` : ''}</span><span title="${out ? h(labelOf(out.to)) : ''}">${out ? `→ ${partyInline(out.to)}` : ''}</span></div></article>`;
}

function drawBoard(now) {
  // Agents the selected one is trading work with stay bright; the rest step back.
  const near = new Set([selected, ...view.links.filter(l => l.from === selected || l.to === selected).flatMap(l => [l.from, l.to])]);
  put($('show-chips'), agentFilterControls('board', view.all, view.links, now, view.d));
  $('tally').textContent = `${view.all.filter(s => s.working).length} working, ${view.all.filter(s => s.state === 'idle').length} idle`;
  if (filter.show === 'project' && !view.shown.length) {
    put($('board'), `<p class="lane-empty project-empty">${filter.project ? `No agents are on open tickets in ${h(filter.project)}.` : 'Choose a project to see its open-ticket agents.'}</p>`);
    return;
  }
  put($('board'), COLUMNS.map(col => {
    const list = view.shown.filter(s => s.column === col.id);
    return `<div class="lane"><h2 class="lane-head"><span>${col.name}</span><span class="lane-count">${list.length}</span></h2>${list.map(s => card(s, near, now)).join('') || '<p class="lane-empty">Nobody active</p>'}</div>`;
  }).join(''));
}

const STAGE_BRIGHT = { origin: '#e2e8f0', plan: '#a78bfa', build: '#38bdf8', test: '#4ade80', accept: '#f472b6', support: '#94a3b8' };
const clip = (s, max) => {
  const str = String(s ?? '');
  return str.length > max ? `${str.slice(0, Math.max(1, max - 1))}…` : str;
};

function drawTopoLegend() {
  const el = $('topo-legend');
  if (!el || drawn.get(el)) return;
  const stages = Object.entries(STAGE_COLORS).map(([k, color]) => `<span class="tl-item"><i class="tl-dot" data-color="${color}"></i>${k[0].toUpperCase()}${k.slice(1)}</span>`).join('');
  put(el, `<div class="tl-grid">
    <div class="tl-sec"><strong>Stages</strong><div class="tl-row">${stages}</div></div>
    <div class="tl-sec"><strong>Flow lines</strong><div class="tl-row">
      <span class="tl-line"><i data-line-color="${COMM_COLORS.ticket}"></i>Ticket</span>
      <span class="tl-line"><i class="return" data-line-color="${COMM_COLORS.ticket}"></i>Sent back</span>
      <span class="tl-line"><i class="message" data-line-color="${COMM_COLORS.message}"></i>Message</span>
      <span class="tl-line"><i class="message" data-line-color="#f59e0b"></i>Escalated</span>
    </div></div>
    <div class="tl-sec"><strong>Signs</strong><div class="tl-row"><span>Cyan ring = working</span><span>! / Octagon = trouble</span><span>Bottom bar = context %</span></div></div>
    <div class="tl-sec"><strong>Controls</strong><div class="tl-row"><span>Click = inspect · Dbl-click / Enter = Assistant · Right-click = wheel · Drag = pan · Esc = close preview</span></div></div>
  </div>`);
}

function edgeTone(l) {
  if (l.state === 'dead') return { color: '#ef4444', marker: 'ar-crit', cls: 'crit' };
  if (l.state === 'escalated') return { color: '#f59e0b', marker: 'ar-warn', cls: 'warn' };
  const kind = kindOf(l);
  const back = l.kind === 'ticket' && l.sentBack;
  return { color: commColor(l), marker: back ? 'ar-return' : `ar-${kind}`, cls: '' };
}

function edgeInfo(l, places) {
  const sender = l.kind === 'ticket' && l.from === HUMAN ? l.sender : null;
  const ticket = l.ticket ? (view.d.tickets || []).find(t => String(t.id) === String(l.ticket)) : null;
  const endpointName = id => {
    const node = places.get(id);
    if (!node) return labelOf(id);
    if (node.human) return HUMAN_NAME;
    if (node.origin) return node.fullName || node.name;
    return node.seat ? `${node.name}${node.job ? ` (${node.job})` : ''}` : labelOf(node.agentId || node.id);
  };
  const fromName = sender ? `${HUMAN_NAME} (${sender})` : endpointName(l.from);
  const toName = endpointName(l.to);
  const back = l.kind === 'ticket' && l.sentBack;
  const kindWord = back ? 'Sent back' : l.kind === 'ticket' ? 'Ticket' : 'Message';
  const title = `${fromName} to ${toName}${ticket ? `, ${ticket.workspace || 'Unknown project'}, ${ticket.stage || l.stage || 'unknown stage'}, ${l.ticket}, ${ticket.state}` : ''}: ${l.text}`;
  const description = `${kindWord}: ${title}${l.count > 1 ? ` (${l.count} hand-offs)` : ''}`;
  return { fromName, toName, ticket, back, kindWord, description };
}

function nodeDetailState(n) {
  const human = n.id === HUMAN;
  const origin = Boolean(n.origin);
  const onTicket = Boolean(n.seat || n.ticketBranchAgent);
  const c = human || origin ? null : condition(n);
  const pct = human || origin ? null : used(n);
  const state = human ? 'Requests and answers'
    : origin ? 'External sender'
    : n.seat ? (n.ticketBlocked || n.blocked ? 'Blocked' : n.working ? 'Working' : 'Done')
    : spoken(n);
  const stateLabel = n.ticketBranchAgent && n.ticketBlocked && !state.toLowerCase().includes('blocked') ? `${state} · Blocked` : state;
  const detail = onTicket ? `${n.workspace}, ${n.ticket}, ${n.stage}, ${stateLabel}` : `${n.job || ''}${n.job ? ', ' : ''}${stateLabel}`;
  const fullName = human ? HUMAN_NAME : (n.fullName || n.name);
  const label = human
    ? 'Jay, Requests and answers'
    : [fullName, n.job, onTicket ? n.workspace : null, onTicket ? n.ticket : null, onTicket ? n.stage : null, stateLabel, pct === null ? null : `${pct}% context`].filter(Boolean).join(', ');
  const tip = onTicket ? `${n.request}: ${detail}` : `${detail}${pct === null ? ', context unknown' : `, ${pct}% context`}`;
  return { human, origin, onTicket, c, pct, stateLabel, fullName, label, tip };
}

function renderConstellation(canvas, topologyAll, topoTickets, rawLinks, now) {
  const scrollTop = canvas.scrollTop, scrollLeft = canvas.scrollLeft;
  const box = canvas.getBoundingClientRect();
  const minW = Math.max(360, canvas.clientWidth || box.width || 912);
  const minH = Math.max(320, canvas.clientHeight || box.height || 460);
  const knownAgents = new Set(view.all.map(s => s.id));
  const L = constellationLayout(topologyAll, topoTickets, rawLinks, { minWidth: minW, minHeight: minH, knownAgents });
  if (topoFocusTicket && !L.tickets.some(t => t.id === topoFocusTicket)) topoFocusTicket = null;

  // Ticket focus strip above the map canvas.
  const tStrip = $('topo-tickets');
  if (tStrip) {
    if (L.tickets.length) {
      tStrip.hidden = false;
      put(tStrip, `<span class="tt-kicker">Tickets</span><button type="button" class="tt-pill${topoFocusTicket === null ? ' active' : ''}" data-topo-ticket="" aria-pressed="${topoFocusTicket === null}">All <span class="filter-count">${L.tickets.length}</span></button>${L.tickets.map(t => {
        const activeTicket = topoFocusTicket === t.id;
        const tone = t.state === 'blocked' ? 'warn' : t.state === 'open' ? 'info' : 'ok';
        const tip = `${t.workspace} · ${t.id} (${t.state}${t.stage ? `, ${t.stage}` : ''}): ${t.error || t.request}`;
        return `<button type="button" class="tt-pill ${tone}${activeTicket ? ' active' : ''}" data-topo-ticket="${h(t.id)}" aria-pressed="${activeTicket}" title="${h(tip)}"><span class="dot ${tone}"></span><span class="tt-ws">${h(clip(t.workspace, 16))}</span><span class="tt-id mono">${h(clip(t.id, 14))}</span></button>`;
      }).join('')}`);
    } else {
      tStrip.hidden = true;
      put(tStrip, '');
    }
  }

  const places = new Map(L.nodes.map(n => [n.id, n]));
  const jayWaiting = queue(view.d, now).items.length;

  // Ticket hop order badges when a single ticket is focused.
  const focusEdgeOrder = new Map();
  const focusNodeIds = new Set();
  if (topoFocusTicket) {
    focusNodeIds.add(HUMAN);
    const matching = L.edges.filter(e => String(e.ticket) === String(topoFocusTicket)).sort((a, b) => a.at - b.at);
    matching.forEach((e, idx) => {
      focusEdgeOrder.set(e.key, `${e.sentBack ? '↩' : ''}${idx + 1}`);
      focusNodeIds.add(e.from);
      focusNodeIds.add(e.to);
    });
  }

  const touchesSelected = l => l.agentFrom === selected || l.agentTo === selected || l.from === selected || l.to === selected;
  const nearSelected = new Set([selected, ...L.edges.filter(touchesSelected).flatMap(l => [l.from, l.to, l.agentFrom, l.agentTo])]);

  // Adjacency for smooth zero-redraw hover highlight.
  const adj = new Map();
  const addAdj = (nodeId, edgeKey, peerId) => {
    const entry = adj.get(nodeId) || { edges: new Set(), nodes: new Set([nodeId]) };
    entry.edges.add(edgeKey);
    entry.nodes.add(peerId);
    adj.set(nodeId, entry);
  };

  const edgeMeta = new Map();
  const ticketLatest = new Map();
  for (const e of L.edges.filter(x => x.kind === 'ticket')) {
    const prev = ticketLatest.get(e.ticket) || 0;
    if (e.at > prev) ticketLatest.set(e.ticket, e.at);
  }

  const renderedEdges = L.edges.map(l => {
    const a = places.get(l.from), b = places.get(l.to);
    if (!a || !b || !l.d) return null;
    addAdj(l.from, l.key, l.to);
    addAdj(l.to, l.key, l.from);
    const info = edgeInfo(l, places);
    const tone = edgeTone(l);
    edgeMeta.set(l.key, { ...l, ...info, tone });

    const inFocusTicket = !topoFocusTicket || String(l.ticket) === String(topoFocusTicket);
    const hot = topoFocusTicket ? String(l.ticket) === String(topoFocusTicket) : touchesSelected(l);
    const newest = l.kind === 'ticket' && info.ticket?.state === 'open' && info.ticket.hops?.at(-1)?.state === 'running' && l.at === ticketLatest.get(l.ticket);
    const kind = kindOf(l);
    const dim = topoFocusTicket ? !inFocusTicket : false;
    const cls = `t-edge ${kind}${l.kind === 'message' ? ' dash' : ''}${info.back ? ' return dash' : ''}${newest ? ' newest' : ''}${tone.cls ? ` ${tone.cls}` : ''}${hot ? ' hot' : dim ? ' dim' : ' rest'}`;
    const rawKey = `${l.agentFrom || l.from}>${l.agentTo || l.to}>${l.kind}${l.ticket ? `>${l.ticket}` : ''}`;

    const badgeTxt = focusEdgeOrder.get(l.key) || (l.state === 'dead' ? '✕' : l.state === 'escalated' ? '!' : l.count > 1 ? String(l.count) : '');
    const badgeCls = l.state === 'dead' ? 'crit' : l.state === 'escalated' ? 'warn' : info.back ? 'return' : kind;
    const badgeW = Math.max(18, badgeTxt.length * 7 + 10);
    const badge = badgeTxt
      ? `<g class="t-edge-badge ${badgeCls}${dim ? ' dim' : ''}" aria-hidden="true"><rect x="${Math.round(l.labelX - badgeW / 2)}" y="${Math.round(l.labelY - 9)}" width="${badgeW}" height="18" rx="9"/><text class="t-edge-count" x="${l.labelX}" y="${l.labelY + 4}">${h(badgeTxt)}</text></g>`
      : '';

    return {
      hot,
      html: `<g class="t-handoff" role="button" tabindex="0" data-handoff="${h(l.key)}" data-edge-key="${h(l.key)}" data-edge-from="${h(l.from)}" data-edge-to="${h(l.to)}" aria-label="${h(info.description)}"><path class="t-edge-hit" d="${l.d}"/><path class="${cls}" data-key="${h(l.key)}" data-raw-key="${h(rawKey)}" data-stroke="${tone.color}" d="${l.d}" marker-end="url(#${tone.marker})" aria-hidden="true"/>${badge}</g>`,
    };
  }).filter(Boolean).sort((a, b) => Number(a.hot) - Number(b.hot));

  const nodeMeta = new Map();
  const clipDefs = [];
  const renderedNodes = L.nodes.map((n, idx) => {
    const det = nodeDetailState(n);
    const selectedId = n.human || n.origin ? null : (n.agentId || n.id);
    const stageBright = STAGE_BRIGHT[n.column] || STAGE_BRIGHT.support;
    const isSel = selectedId && selectedId === selected;
    const inFocus = topoFocusTicket ? focusNodeIds.has(n.id) : true;
    const dim = topoFocusTicket ? !inFocus : !(n.human || n.origin || nearSelected.has(n.id) || det.c || n.working);
    const cardCls = [
      't-node',
      n.pooled ? 't-pool-card' : 't-station',
      `stage-${h(n.column || 'support')}`,
      n.human ? 'human' : '',
      n.origin ? 'origin' : '',
      n.working ? 'working' : '',
      n.blocked || n.ticketBlocked ? 'blocked' : '',
      det.c?.tone === 'crit' ? 'is-crit' : det.c?.tone === 'warn' ? 'is-warn' : '',
      n.done ? 'done' : '',
      n.state === 'benched' ? 'benched' : '',
      isSel ? 'selected' : '',
      dim ? 'dim' : '',
    ].filter(Boolean).join(' ');

    nodeMeta.set(n.id, { node: n, ...det });

    const avR = n.pooled ? 11 : 10;
    const avX = n.x + 19;
    const avY = n.y + (n.pooled ? 23 : 21);
    const hasPic = !n.human && !n.origin && picture(n.avatar);
    let avatarContent = '';
    if (hasPic) {
      const clipId = `t-clip-${idx}`;
      clipDefs.push(`<clipPath id="${clipId}"><circle cx="${avX}" cy="${avY}" r="${avR}"/></clipPath>`);
      avatarContent = `<image href="${h(encodeURI(n.avatar))}" x="${avX - avR}" y="${avY - avR}" width="${avR * 2}" height="${avR * 2}" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMid slice"/>`;
    } else {
      const avText = n.human ? 'JY' : n.origin ? (n.code || 'IO') : initials(det.fullName);
      avatarContent = `<text class="t-av-txt" x="${avX}" y="${avY + (n.pooled ? 3.5 : 4)}">${h(avText)}</text>`;
    }

    const workRing = !n.human && !n.origin && n.working ? `<circle class="t-working-ring" cx="${avX}" cy="${avY}" r="${avR + 3.5}"/>` : '';
    let alertMark = '';
    if (!n.human && !n.origin && (n.blocked || n.ticketBlocked)) {
      const ox = n.x + n.w - 18, oy = n.y - 6;
      alertMark = `<g class="t-alert-group" aria-hidden="true"><path class="t-stop-mark" d="M${ox + 4.1} ${oy}h5.8l4.1 4.1v5.8l-4.1 4.1h-5.8L${ox} ${oy + 9.9}V${oy + 4.1}z"/><path class="stop-bar" d="M${ox + 3} ${oy + 5.6}h8v2.8h-8z"/></g>`;
    } else if (!n.human && !n.origin && det.c) {
      const toneCls = det.c.tone === 'warn' ? ' warn' : '';
      alertMark = `<g class="t-alert-group" aria-hidden="true"><path class="t-alert-mark${toneCls}" d="M${n.x + n.w - 11} ${n.y - 6}l8 14h-16z"/><text class="t-alert-text" x="${n.x + n.w - 11}" y="${n.y + 6}">!</text></g>`;
    }

    const textX = avX + avR + 4;
    const subX = n.pooled ? textX : n.x + 11;
    const titleY = n.y + (n.pooled ? 20 : 26);
    const subY = n.y + (n.pooled ? 37 : 48);
    const hasTopPills = !n.human && !n.origin && !n.pooled && ((n.queuedCount > 0) || (n.activeCount > 1));
    const maxNameChars = Math.floor((n.x + n.w - 2 - textX) / 8);
    const maxSubChars = Math.floor((n.x + n.w - 8 - subX - (hasTopPills ? 52 : 0)) / 6.6);
    const displayName = n.human ? HUMAN_NAME : clip(n.name, maxNameChars);

    // Subtitle: role job or ticket workspace · stage.
    const subText = n.human ? (jayWaiting ? `${jayWaiting} waiting` : 'Requests')
      : n.origin ? clip(n.job || 'origin', maxSubChars)
      : n.seat ? `${clip(n.workspace, Math.max(4, maxSubChars - 9))} · ${clip(n.stage, 6)}`
      : clip(n.job || modelOf(n), maxSubChars);

    // Right-side micro pills (queued/active) & context %.
    let badgeHtml = '';
    if (!n.human && !n.origin && !n.pooled) {
      const pillsOut = [];
      if (n.queuedCount > 0) pillsOut.push({ txt: `${n.queuedCount}q`, cls: 'warn' });
      if (n.activeCount > 1) pillsOut.push({ txt: `${n.activeCount}×`, cls: 'info' });
      let px = n.x + n.w - 8;
      for (const p of pillsOut.reverse()) {
        const pw = Math.max(22, p.txt.length * 7 + 8);
        px -= pw;
        badgeHtml += `<g class="t-mini-pill ${p.cls}" aria-hidden="true"><rect x="${px}" y="${n.y + 35}" width="${pw}" height="17" rx="8.5"/><text x="${px + pw / 2}" y="${n.y + 47.5}">${h(p.txt)}</text></g>`;
        px -= 4;
      }
    }

    // Telemetry micro-line (row 3) + bottom context progress bar.
    let microHtml = '';
    let ctxBarHtml = '';
    if (!n.pooled) {
      const barW = n.w - 16;
      const barY = n.y + n.h - 6;
      const microLimit = Math.floor((n.w - 18 - (det.pct === null ? 0 : 36)) / 6.4);
      let microTxt = '';
      let microCls = 't-micro';
      if (n.human) {
        microTxt = 'Decisions & asks';
      } else if (n.origin) {
        microTxt = n.fullName === 'fleet-api' ? 'Router & alerts' : 'CLI supervisor';
      } else if (n.issue) {
        microTxt = clip(n.issue.text, microLimit);
        microCls += ' crit';
      } else if (n.blocked || n.ticketBlocked) {
        microTxt = n.working && n.nowDoing ? clip(n.nowDoing.label, microLimit) : 'Blocked';
        microCls += n.working ? ' info' : ' warn';
      } else if (n.working && n.nowDoing) {
        microTxt = clip(n.nowDoing.label, microLimit);
        microCls += ' info';
      } else if (n.seat && n.done) {
        microTxt = `Done · ${clip(n.ticket, Math.max(4, microLimit - 7))}`;
      } else if (n.state === 'benched') {
        microTxt = 'Benched';
      } else {
        microTxt = clip(`Idle ${ago(n.activityAt || n.lastAt, now).replace(/ ago$/, '')}`, microLimit);
      }
      const pctLabel = det.pct !== null ? `<text class="t-ctx-pct${det.pct >= 100 ? ' crit' : det.pct >= 80 ? ' warn' : ''}" x="${n.x + n.w - 8}" y="${n.y + 69}" text-anchor="end">${det.pct}%</text>` : '';
      microHtml = `<text class="${microCls}" x="${n.x + 11}" y="${n.y + 69}">${h(microTxt)}</text>${pctLabel}`;
      if (det.pct !== null) {
        const fillW = Math.max(3, roundSvg(barW * Math.min(100, det.pct) / 100));
        const fillColor = det.pct >= 100 ? '#ef4444' : det.pct >= 80 ? '#f59e0b' : '#6366f1';
        ctxBarHtml = `<rect class="t-ctx-track" x="${n.x + 8}" y="${barY}" width="${barW}" height="3" rx="1.5"/><rect class="t-ctx-fill" data-fill="${fillColor}" x="${n.x + 8}" y="${barY}" width="${fillW}" height="3" rx="1.5"/>`;
      } else if (!n.human && !n.origin) {
        ctxBarHtml = `<rect class="t-ctx-track unknown" x="${n.x + 8}" y="${barY}" width="${barW}" height="2.5" rx="1.25"/>`;
      }
    } else if (det.pct !== null) {
      const barW = n.w - 14;
      const fillW = Math.max(3, roundSvg(barW * Math.min(100, det.pct) / 100));
      const fillColor = det.pct >= 100 ? '#ef4444' : det.pct >= 80 ? '#f59e0b' : '#6366f1';
      ctxBarHtml = `<rect class="t-ctx-track" x="${n.x + 7}" y="${n.y + n.h - 5}" width="${barW}" height="2.5" rx="1.25"/><rect class="t-ctx-fill" data-fill="${fillColor}" x="${n.x + 7}" y="${n.y + n.h - 5}" width="${fillW}" height="2.5" rx="1.25"/>`;
    }

    const interactiveAttrs = selectedId
      ? `role="button" tabindex="0" data-agent="${h(selectedId)}" data-focus="node-${h(selectedId)}"`
      : 'tabindex="0"';
    const selRect = isSel ? `<rect class="t-selection-ring" x="${n.x - 3}" y="${n.y - 3}" width="${n.w + 6}" height="${n.h + 6}" rx="14"/>` : '';
    const focusRect = `<rect class="t-focus" x="${n.x - 4}" y="${n.y - 4}" width="${n.w + 8}" height="${n.h + 8}" rx="15"/>`;

    return `<g class="${cardCls}" data-node-id="${h(n.id)}" ${interactiveAttrs} aria-label="${h(det.label)}"><title>${h(n.human ? HUMAN_NAME : `${det.fullName} — ${det.tip}`)}</title>
      ${selRect}${focusRect}
      <rect class="t-card-bg" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="11"/>
      <rect class="t-stage-bar" data-fill="${stageBright}" x="${n.x + 2}" y="${n.y + 7}" width="3.5" height="${n.h - 14}" rx="1.75"/>
      ${workRing}<circle class="t-av-circle" cx="${avX}" cy="${avY}" r="${avR}"/>
      ${avatarContent}
      <text class="t-card-name" x="${textX}" y="${titleY}">${h(displayName)}</text>
      <text class="t-card-sub${n.human && jayWaiting ? ' warn' : ''}" x="${subX}" y="${subY}">${h(subText)}</text>
      ${badgeHtml}${microHtml}${ctxBarHtml}${alertMark}
    </g>`;
  }).join('');

  // Fit means the full width. Extra rows scroll down, so the letters never shrink to make room.
  const availW = Math.max(360, minW - 6);
  const fitScale = Math.max(0.9, Math.min(1, availW / L.width));
  const scale = topoZoom === 'fit' ? fitScale : Number(topoZoom) || 1;
  const svgW = Math.max(320, Math.round(L.width * scale));
  const svgH = Math.max(240, Math.round(L.height * scale));

  const edgeDefs = [
    ['ticket', COMM_COLORS.ticket],
    ['msg', COMM_COLORS.message],
    ['return', COMM_COLORS.ticket],
    ['warn', '#f59e0b'],
    ['crit', '#ef4444'],
  ].map(([id, color]) => `<marker id="ar-${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1.3 8.8 5 0 8.7z" data-fill="${color}"/></marker>`).join('');

  const colBands = L.columns.map(col => {
    const colColor = STAGE_BRIGHT[col.id] || STAGE_BRIGHT.support;
    const countTxt = col.id === 'origin' ? '' : ` · ${col.count}`;
    return `<g class="t-col-group" aria-hidden="true">
      <rect class="t-col-band" x="${col.x - 6}" y="${col.y}" width="${col.w + 12}" height="${col.h}" rx="12"/>
      <circle data-fill="${colColor}" cx="${col.x + 8}" cy="${col.y + 18}" r="4"/>
      <text class="t-col-head" x="${col.x + 18}" y="${col.y + 22}">${h(col.name)}${countTxt}</text>
    </g>`;
  }).join('');

  const poolHeader = L.poolTop !== null
    ? `<text class="t-group-title" x="18" y="${L.poolTop + 14}">Idle &amp; benched · ${L.poolCount}</text><line class="t-pool-rule" x1="18" y1="${L.poolTop + 20}" x2="${L.width - 18}" y2="${L.poolTop + 20}"/>`
    : '';

  topoMeta = { nodes: nodeMeta, edges: edgeMeta, adj, ticketEdges: new Map() };
  view.topoEdges = L.edges;

  put(canvas, `<svg viewBox="0 0 ${L.width} ${L.height}" id="topoSvg" class="topo-constellation" width="${svgW}" height="${svgH}" role="group" aria-label="Fleet topology constellation"><defs>${edgeDefs}${clipDefs.join('')}</defs>${colBands}${poolHeader}<g id="edges">${renderedEdges.map(e => e.html).join('')}</g><g id="nodes">${renderedNodes}</g></svg>`);

  // Compact HUD: inline mini key + live fleet stats + zoom controls.
  const hud = $('topo-hud');
  if (hud) {
    const workingCnt = topologyAll.filter(s => s.working).length;
    const troubleCnt = topologyAll.filter(s => condition(s) || s.blocked).length;
    const zoomPct = Math.round(scale * 100);
    const keyHtml = `<div class="t-comm-key" aria-label="Communication line key">
      <span class="t-comm-item"><i data-line-color="${COMM_COLORS.ticket}"></i>Ticket</span>
      <span class="t-comm-item"><i class="return" data-line-color="${COMM_COLORS.ticket}"></i>Sent back</span>
      <span class="t-comm-item"><i class="message" data-line-color="${COMM_COLORS.message}"></i>Message</span>
    </div>`;
    const statsHtml = `<span class="hud-stats">${L.nodes.length} stations · ${workingCnt} working${troubleCnt ? ` · <strong class="hud-trouble">${troubleCnt} need attention</strong>` : ''} · ${renderedEdges.length} flows</span>`;
    const zoomHtml = `<div class="hud-zoom" role="group" aria-label="Zoom">
      <button type="button" class="hud-btn" data-topo-zoom="out" aria-label="Zoom out" title="Zoom out">−</button>
      <button type="button" class="hud-btn${topoZoom === 'fit' ? ' active' : ''}" data-topo-zoom="fit" aria-pressed="${topoZoom === 'fit'}">Fit (${zoomPct}%)</button>
      <button type="button" class="hud-btn${topoZoom === 1 ? ' active' : ''}" data-topo-zoom="1" aria-pressed="${topoZoom === 1}">100%</button>
      <button type="button" class="hud-btn" data-topo-zoom="in" aria-label="Zoom in" title="Zoom in">+</button>
    </div>`;
    put(hud, `${keyHtml}${statsHtml}${zoomHtml}`);
  }

  canvas.scrollTop = scrollTop;
  canvas.scrollLeft = scrollLeft;
}
const roundSvg = v => Math.round(v * 10) / 10;

function renderPipelines(canvas, topologyAll, topoTickets, rawLinks, now) {
  const scrollTop = canvas.scrollTop, scrollLeft = canvas.scrollLeft;
  const tStrip = $('topo-tickets');
  if (tStrip) { tStrip.hidden = true; put(tStrip, ''); }

  const P = pipelineModel(topologyAll, topoTickets, rawLinks, view.detailLinks, now);
  const trackCards = P.tracks.map(track => {
    const tone = track.state === 'blocked' ? 'crit' : track.state === 'open' ? 'info' : 'ok';
    const stateLabel = track.state === 'blocked' ? 'Blocked' : track.state === 'open' ? 'Open' : 'Done';
    const stepsHtml = track.steps.map((step, i) => {
      const stageColor = STAGE_BRIGHT[step.col] || STAGE_BRIGHT.support;
      const cls = [
        'pipe-step',
        step.human ? 'human' : '',
        step.working ? 'working' : '',
        step.blocked ? 'blocked' : '',
        step.id === selected ? 'selected' : '',
        step.sentBack ? 'sent-back' : '',
      ].filter(Boolean).join(' ');
      const attrs = step.human
        ? `aria-label="${h(`${step.name}, origin`)}"`
        : `role="button" tabindex="0" data-agent="${h(step.id)}" aria-label="${h(`${step.name}${step.job ? `, ${step.job}` : ''}, ${step.stage || step.state}`)}"`;
      const arrow = i > 0 ? (step.handoffKey
        ? `<button type="button" class="pipe-conn${step.sentBack ? ' return' : ''}" data-handoff="${h(step.handoffKey)}" aria-label="${h(`${P.tracks.find(x => x.id === track.id)?.steps[i - 1]?.name || ''} to ${step.name}${step.sentBack ? ' (sent back)' : ''}`)}" title="${step.sentBack ? 'Sent back — click for details' : 'Click for hand-off details'}">${step.sentBack ? '↩' : '→'}</button>`
        : `<span class="pipe-conn static" aria-hidden="true">${step.sentBack ? '↩' : '→'}</span>`) : '';
      const stepBody = `<span class="pipe-step-dot" data-color="${stageColor}"></span><span class="pipe-step-body"><span class="pipe-step-name">${h(step.name)}</span><span class="pipe-step-meta">${h(step.stage || step.job || step.state)}${step.working ? ' · running' : step.blocked ? ' · blocked' : ''}</span></span>`;
      const nodeEl = step.human
        ? `<div class="${cls}" ${attrs}>${stepBody}</div>`
        : `<button type="button" class="${cls}" ${attrs}>${stepBody}</button>`;
      return `<span class="pipe-unit">${arrow}${nodeEl}</span>`;
    }).join('');
    const blockerBanner = track.error
      ? `<div class="pipe-blocker" role="status"><span class="pill crit">Blocked</span><span>${h(track.error)}</span>${track.state === 'blocked' ? `<button type="button" class="pipe-unblock" data-need="${h(track.id)}">Resolve…</button>` : ''}</div>`
      : '';
    const reqText = String(track.request || track.id).trim();
    const reqFirst = reqText.split('\n')[0];
    const isLongReq = reqText.length > 180 || reqText.includes('\n');
    const reqHtml = isLongReq
      ? `<p class="pipe-request">${h(clip(reqFirst, 180))}</p><details class="pipe-req-more"><summary>Full request</summary><p class="pipe-req-full">${h(reqText)}</p></details>`
      : `<p class="pipe-request">${h(reqText)}</p>`;
    return `<article class="pipe-card ${tone}">
      <header class="pipe-head">
        <div class="pipe-badges"><span class="pill ${tone}">${stateLabel}</span><span class="pill neutral">${h(track.workspace)}</span><span class="pill neutral mono">${h(track.id)}</span>${track.stage ? `<span class="pill neutral">${h(track.stage)}</span>` : ''}</div>
        <span class="age">${h(track.age)}</span>
      </header>
      ${reqHtml}
      ${blockerBanner}
      <div class="pipe-stepper">${stepsHtml}</div>
    </article>`;
  }).join('');

  const unattachedHtml = P.unattached.length ? `<section class="pipe-section">
    <h3 class="pipe-sec-title">Active outside tickets (${P.unattached.length})</h3>
    <div class="pipe-agent-grid">${P.unattached.map(s => {
      const c = condition(s);
      return `<button type="button" class="pipe-agent-card${s.id === selected ? ' selected' : ''}${c ? ` ${c.tone}` : ''}" data-agent="${h(s.id)}">
        <div class="pipe-agent-top"><strong>${h(s.name)}</strong>${s.job ? ` <span class="agent-job">${h(s.job)}</span>` : ''}${c ? `<span class="pill ${c.tone}">${h(c.text)}</span>` : `<span class="pill info">Working</span>`}</div>
        <p class="pipe-agent-now">${h(s.issue?.text || s.nowDoing?.label || modelOf(s))}</p>
      </button>`;
    }).join('')}</div>
  </section>` : '';

  const msgHtml = P.directMessages.length ? `<section class="pipe-section">
    <h3 class="pipe-sec-title">Direct messages (last 6h · ${P.directMessages.length})</h3>
    <div class="pipe-msg-list">${P.directMessages.map(m => {
      const tone = m.state === 'dead' ? 'crit' : m.state === 'escalated' ? 'warn' : 'neutral';
      return `<button type="button" class="pipe-msg-row" data-handoff="${h(m.key)}">
        <span class="pill ${tone}">${h(m.state || 'sent')}</span>
        <span class="pipe-msg-route">${h(m.fromName)} → ${h(m.toName)}</span>
        <span class="pipe-msg-text">${h(m.text)}</span>
        <span class="age">${h(m.age)}</span>
      </button>`;
    }).join('')}</div>
  </section>` : '';

  const emptyState = !P.tracks.length && !P.unattached.length && !P.directMessages.length
    ? '<p class="pipe-empty">No open tickets, active agents, or recent messages match this filter.</p>'
    : '';

  topoMeta = { nodes: new Map(), edges: new Map(), adj: new Map(), ticketEdges: new Map() };
  view.topoEdges = [];
  put(canvas, `<div class="pipe-view">${trackCards ? `<section class="pipe-section"><h3 class="pipe-sec-title">Ticket pipelines (${P.tracks.length})</h3><div class="pipe-list">${trackCards}</div></section>` : ''}${unattachedHtml}${msgHtml}${emptyState}</div>`);

  const hud = $('topo-hud');
  if (hud) {
    put(hud, `<span class="hud-stats">${P.tracks.length} ticket ${P.tracks.length === 1 ? 'pipeline' : 'pipelines'} · ${P.unattached.length} unattached active · ${P.directMessages.length} direct messages</span><span class="sub-note">Click any step to inspect · Click any arrow to read hand-off</span>`);
  }
  canvas.scrollTop = scrollTop;
  canvas.scrollLeft = scrollLeft;
}

function drawTopology() {
  const now = Date.now();
  const canvas = $('topo');
  const topologyAll = filter.show === 'working' || filter.show === 'ateam'
    ? view.shown
    : [...view.shown, ...view.all.filter(s => s.seat && !s.working && (filter.show !== 'project' || s.workspace === filter.project))];
  put($('topo-agent-filters'), agentFilterControls('topology', view.all, view.links, now, view.d));
  put($('topo-lens'), `<button type="button" class="chip${topoLayout === 'circles' ? ' active' : ''}" id="topo-lens-circles" data-topo-lens="circles" aria-pressed="${topoLayout === 'circles'}">Circles</button><button type="button" class="chip${topoLayout === 'map' ? ' active' : ''}" id="topo-lens-map" data-topo-lens="map" aria-pressed="${topoLayout === 'map'}">Map</button><button type="button" class="chip${topoLayout === 'pipelines' ? ' active' : ''}" id="topo-lens-pipelines" data-topo-lens="pipelines" aria-pressed="${topoLayout === 'pipelines'}">Pipelines</button><button type="button" class="chip${topoLayout === 'constellation' ? ' active' : ''}" id="topo-lens-constellation" data-topo-lens="constellation" aria-pressed="${topoLayout === 'constellation'}">Constellation</button>`);
  put($('topo-chips'), chips('topo', [['all', 'All flows'], ['ticket', `<span class="dot" data-color="${COMM_COLORS.ticket}"></span>Tickets`], ['msg', `<span class="dot" data-color="${COMM_COLORS.message}"></span>Messages`]]) + (SAMPLE ? '<button type="button" class="chip primary" id="simulate">Simulate a hand-off</button>' : ''));
  drawTopoLegend();

  const topoTickets = (view.d.tickets || []).filter(t => filter.show !== 'project' || !filter.project || t.workspace === filter.project);
  const activeTicketIds = new Set(topoTickets.filter(t => ['open', 'blocked'].includes(t.state)).map(t => String(t.id)));
  const seenKeys = new Set(view.links.map(l => l.key));
  const combinedLinks = [
    ...view.links,
    ...(view.detailLinks || []).filter(l => l.kind === 'ticket' && activeTicketIds.has(String(l.ticket)) && !seenKeys.has(l.key)),
  ];
  const rawLinks = combinedLinks.filter(l => (filter.topo === 'all' || kindOf(l) === filter.topo)
    && (filter.show !== 'project' || !l.ticket || topoTickets.some(t => String(t.id) === String(l.ticket))));

  if (topoLayout === 'circles') renderCircles(canvas, circleFlows(topoTickets, now), now, errors.includes('tickets'));
  else if (topoLayout === 'map') renderMapTopology();
  else if (topoLayout === 'pipelines') renderPipelines(canvas, topologyAll, topoTickets, rawLinks, now);
  else renderConstellation(canvas, topologyAll, topoTickets, rawLinks, now);
}

function applyTopoHoverHighlight(kind, id) {
  const svg = $('topoSvg');
  if (!svg?.querySelectorAll) return;
  for (const el of svg.querySelectorAll('.is-hover')) el.classList.remove('is-hover');
  if (!kind || !id) { svg.classList.remove('topo-has-hover'); return; }
  svg.classList.add('topo-has-hover');
  if (kind === 'node') {
    const entry = topoMeta.adj.get(id);
    for (const el of svg.querySelectorAll('.t-node')) {
      const nid = el.dataset.nodeId;
      if (nid === id || entry?.nodes.has(nid)) el.classList.add('is-hover');
    }
    for (const el of svg.querySelectorAll('.t-handoff')) {
      if (entry?.edges.has(el.dataset.edgeKey)) el.classList.add('is-hover');
    }
  } else if (kind === 'edge') {
    const e = topoMeta.edges.get(id);
    for (const el of svg.querySelectorAll('.t-handoff')) {
      if (el.dataset.edgeKey === id) el.classList.add('is-hover');
    }
    for (const el of svg.querySelectorAll('.t-node')) {
      const nid = el.dataset.nodeId;
      if (e && (nid === e.from || nid === e.to)) el.classList.add('is-hover');
    }
  }
}

function positionHovercard(card, anchorEl) {
  if (!card || !anchorEl || typeof anchorEl.getBoundingClientRect !== 'function' || typeof innerWidth !== 'number') return;
  const r = anchorEl.getBoundingClientRect();
  const cw = card.offsetWidth || 300;
  const ch = card.offsetHeight || 160;
  let left = r.right + 12;
  if (left + cw > innerWidth - 14) left = r.left - cw - 12;
  if (left < 12) left = Math.max(12, Math.min(innerWidth - cw - 12, r.left));
  let top = r.top;
  if (top + ch > innerHeight - 14) top = Math.max(58, innerHeight - ch - 14);
  if (top < 58) top = 58;
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
}

function showTopoHover(kind, id, anchorEl) {
  const card = $('topo-hovercard');
  if (!card || topoHoverSuppress) return;
  const now = Date.now();
  let html = '';
  if (kind === 'node') {
    const info = topoMeta.nodes.get(id);
    if (!info) return;
    const n = info.node;
    const badgeHtml = info.human ? '<span class="pill neutral">Human supervisor</span>'
      : info.origin ? '<span class="pill neutral">External origin</span>'
      : pills(n);
    const metaParts = info.human ? ['Directs tickets & decisions']
      : info.origin ? [n.job, info.fullName].filter(Boolean)
      : [n.job, n.model ? modelOf(n) : null, n.lane || null].filter(Boolean);
    const ctxTxt = info.pct === null ? 'unknown' : `${compact(n.tokens)} / ${compact(n.limit)} (${info.pct}%)`;
    const bodyBlock = n.issue ? `<div class="thc-alert crit">${h(n.issue.text)}</div>`
      : n.working && n.nowDoing ? `<div class="thc-now">${h(n.nowDoing.label)}${n.nowDoing.cwd ? ` · <span class="mono">${h(shortDir(n.nowDoing.cwd))}</span>` : ''}</div>`
      : info.onTicket ? `<div class="thc-ticket"><strong>${h(n.ticket)}</strong> · ${h(n.workspace)} · ${h(n.stage)}<p>${h(n.request)}</p></div>` : '';
    const statsBlock = !info.human && !info.origin
      ? `<div class="thc-stats"><span>Context: <strong>${h(ctxTxt)}</strong></span>${n.today !== null ? `<span>Today: <strong>${h(compact(n.today))}</strong></span>` : ''}${n.queuedCount > 0 ? `<span class="warn">Queued: <strong>${n.queuedCount}</strong></span>` : ''}${n.activeCount > 1 ? `<span>Sessions: <strong>${n.activeCount}</strong></span>` : ''}</div>`
      : '';
    const footHint = info.human ? 'Origin of requests & approvals' : info.origin ? 'External system sender' : n.seat ? 'Click to inspect ticket seat' : 'Click to inspect · Enter for Assistant · Right-click for wheel';
    html = `<div class="thc-head"><div><div class="thc-title">${h(info.fullName)}</div><div class="thc-sub">${h(metaParts.join(' · '))}</div></div><div class="thc-badges">${badgeHtml}</div></div>${bodyBlock}${statsBlock}<div class="thc-foot">${h(footHint)}</div>`;
  } else if (kind === 'edge') {
    const e = topoMeta.edges.get(id);
    if (!e) return;
    const stateTxt = e.state || (e.ticket?.state) || '';
    const pillCls = e.state === 'dead' ? 'crit' : e.state === 'escalated' ? 'warn' : e.kind === 'ticket' ? 'info' : 'neutral';
    html = `<div class="thc-head"><div><div class="thc-title">${h(e.fromName)} → ${h(e.toName)}</div><div class="thc-sub">${h(e.kindWord)}${e.ticket ? ` · ${h(e.ticket.workspace)} · ${h(e.ticket.id)}` : ''}</div></div><div class="thc-badges">${stateTxt ? `<span class="pill ${pillCls}">${h(stateTxt)}</span>` : ''}${e.count > 1 ? `<span class="pill neutral mono">×${e.count}</span>` : ''}</div></div><div class="thc-msg">${h(clip(e.text || e.ticket?.request || 'Click to read full message', 220))}</div><div class="thc-foot">${e.at ? `${h(ago(e.at, now))} · ` : ''}Click line for full details</div>`;
  }
  if (!html) return;
  topoActiveHover = { kind, id };
  applyTopoHoverHighlight(kind, id);
  put(card, html);
  card.hidden = false;
  positionHovercard(card, anchorEl);
}

function hideTopoHover() {
  clearTimeout(topoHoverTimer);
  clearTimeout(topoHideTimer);
  topoActiveHover = null;
  const card = $('topo-hovercard');
  if (card) card.hidden = true;
  applyTopoHoverHighlight(null, null);
}

function drawActivity(d, now) {
  const inc = incidents(d, now);
  const incAgents = new Set(inc.filter(x => x.agent).map(x => x.agent));
  const condRows = view.all.filter(s => condition(s) && !incAgents.has(s.id)).map(s => ({
    at: s.activityAt || s.lastAt || now,
    kind: 'alert',
    subject: s.id,
    routeText: labelOf(s.id),
    text: condition(s).text === 'Context full' ? `Context is ${used(s)}% of its limit. Clear it before its next task.` : HEALTH[s.state],
    agent: s.id,
  }));
  const allRows = [
    ...inc.map(x => ({ ...x, kind: 'problem', routeText: x.from && x.to ? `${labelOf(x.from)} → ${labelOf(x.to)}` : (x.agent ? labelOf(x.agent) : x.routeText) })),
    ...view.list.map(m => ({ ...m, kind: kindOf(m), from: m.from, to: m.to, routeText: `${labelOf(m.from)} → ${labelOf(m.to)}`, text: m.text, agent: m.to === HUMAN ? m.from : m.to })),
    ...condRows,
    ...did.map(x => ({ at: x.at, kind: 'you', isHuman: true, routeText: HUMAN_NAME, text: `${x.what}: ${x.result}`, agent: x.agent, bad: !x.ok })),
  ].sort((a, b) => b.at - a.at);
  const probCount = allRows.filter(r => r.kind === 'problem' || r.kind === 'alert').length;
  const rows = allRows.filter(r => {
    if (filter.act === 'all') return true;
    if (filter.act === 'problem') return r.kind === 'problem' || r.kind === 'alert';
    return r.kind === filter.act;
  }).slice(0, 200);
  put($('act-chips'), chips('act', [['all', 'All'], ['problem', `Problems (${probCount})`], ['ticket', 'Tickets'], ['msg', 'Messages'], ['alert', 'Alerts'], ['you', `${h(HUMAN_NAME)} did`]]));
  $('act-count').textContent = `${rows.length} ${rows.length === 1 ? 'event' : 'events'}`;
  const word = { ticket: ['communication-ticket', 'ticket'], msg: ['communication-message', 'message'], alert: ['crit', 'alert'], you: ['ok', h(HUMAN_NAME)] };
  put($('activity'), rows.map((r, i) => {
    const iso = isoTime(r.at);
    const time = iso
      ? `<time class="act-time" datetime="${h(iso)}" title="${h(ago(r.at, now))}">${now - r.at > 86400_000 ? h(ago(r.at, now)) : clock(r.at)}</time>`
      : '<span class="act-time"></span>';
    const route = r.isHuman
      ? `<span class="party"><span class="party-name">${h(HUMAN_NAME)}</span></span>`
      : r.from && r.to
        ? `${partyHtml(r.from)} <span class="route-arrow" aria-hidden="true">→</span> ${partyHtml(r.to)}`
        : r.agent ? partyHtml(r.agent)
        : r.subject ? partyHtml(r.subject)
        : `<span class="party"><span class="party-name">${h(r.routeText)}</span></span>`;
    const badgeCls = r.bad || r.kind === 'problem' ? (r.badge === 'quota warn' || r.badge === 'escalated' ? 'warn' : 'crit') : word[r.kind][0];
    const badgeTxt = r.kind === 'problem' ? h(r.badge || 'problem') : r.kind === 'ticket' && r.sentBack ? 'Sent back' : word[r.kind][1];
    const handoff = r.id && view.detailLinks.find(link => link.moves?.some(m => m.id === r.id));
    const communicationColor = r.kind === 'ticket' ? COMM_COLORS.ticket : r.kind === 'msg' ? COMM_COLORS.message : null;
    return `<div class="act-row" role="button" tabindex="0" data-agent="${h(r.agent || '')}"${r.id && (r.kind === 'ticket' || r.kind === 'msg') ? ` data-handoff="${h(handoff?.key || `activity:${r.id}`)}" data-handoff-move="${h(r.id)}"` : ''} data-focus="row-${i}">${time}<span><span class="pill ${badgeCls}"${communicationColor ? ` data-text-color="${communicationColor}"` : ''}>${badgeTxt}</span></span><span class="act-route" title="${h(r.routeText)}">${route}</span><span class="act-msg" title="${h(r.detail || r.text)}">${r.ticket ? `<span class="pill neutral mono">${h(r.ticket)}</span> ` : ''}${h(r.text)}</span></div>`;
  }).join('') || '<p class="act-row">Nothing yet.</p>');
}

function messageFor(m) {
  if (m.kind === 'ticket') return { text: m.request || 'Ticket request is unavailable.', missing: !m.request };
  if (handoffMessages.has(m.id)) return { text: handoffMessages.get(m.id), missing: false };
  const itemId = m.item_id;
  const item = itemId && (data.inbox || []).find(x => String(x.id) === String(itemId));
  const body = item?.payload?.text;
  if (typeof body === 'string' && body.trim()) return { text: body, missing: false };
  const topic = String(m.topic || '');
  return { text: 'The full text is not saved for this agent.', topic: /^send-/i.test(topic) ? '' : topic, missing: true };
}
function messageText(record) {
  return record?.text || (Array.isArray(record?.content) ? record.content.filter(part => part.type === 'text').map(part => part.text).join('\n') : '');
}
async function resolveHandoffMessage(m) {
  if (SAMPLE || !m.item_id || resolvingHandoffs.has(m.id) || resolvedHandoffIds.has(m.id) || handoffMessages.has(m.id)) return;
  resolvingHandoffs.add(m.id);
  try {
    const recipient = stationOf(m.to);
    const sessionId = m.session_id || recipient?.session || (data.context || []).find(x => x.agent === (m.originalTo || m.to))?.session_id;
    if (/^lch_/i.test(String(m.item_id))) {
      const result = await A.send({ method: 'GET', path: `/api/launches/${encodeURIComponent(m.item_id)}` });
      const launch = result.body?.data || result.body?.data?.[0];
      const text = messageText(launch) || launch?.request || launch?.prompt || launch?.input;
      if (typeof text === 'string' && text.trim()) handoffMessages.set(m.id, text);
      if (!sessionId && launch?.session_id) {
        const messages = await A.send({ method: 'GET', path: `/api/sessions/${encodeURIComponent(launch.session_id)}/messages` });
        const item = messages.body?.data?.find?.(x => String(x.id) === String(m.item_id));
        const sessionText = messageText(item);
        if (sessionText) handoffMessages.set(m.id, sessionText);
      }
    }
    if (sessionId) {
      const result = await A.send({ method: 'GET', path: `/api/sessions/${encodeURIComponent(sessionId)}/messages` });
      const item = result.body?.data?.find?.(x => String(x.id) === String(m.item_id));
      const text = messageText(item);
      if (text) handoffMessages.set(m.id, text);
    }
  } finally {
    resolvingHandoffs.delete(m.id);
    resolvedHandoffIds.add(m.id);
    if (handoffDetail && (handoffMoveId === m.id || view?.detailLinks.find(x => x.key === handoffDetail)?.moves?.some(x => x.id === m.id))) drawHandoffDetail();
  }
}
function drawHandoffDetail() {
  const panel = $('handoff-detail');
  if (!panel) return;
  const link = handoffDetail && view?.detailLinks.find(x => x.key === handoffDetail);
  const selected = handoffMoveId ? view?.list.find(x => x.id === handoffMoveId) : null;
  if (!link && !selected) { panel.hidden = true; return; }
  const records = [...(link?.moves || [selected])].sort((a, b) => b.at - a.at);
  const current = selected || records[0], type = current.kind === 'ticket' ? 'Ticket' : 'Message';
  const body = messageFor(current);
  if (body.missing) resolveHandoffMessage(current);
  const time = current.at ? new Date(current.at).toLocaleString() : 'Unknown';
  const from = current.originalFrom || current.agentFrom || current.from;
  const to = current.originalTo || current.agentTo || current.to;
  const endpoint = (id, ticketId = current.ticket) => {
    const station = stationOf(id) || view?.all.find(s => s.seat && String(s.ticket) === String(ticketId) && s.name === id);
    if (station?.seat || station?.ticketBranchAgent) return `${station.name}${station.job ? ` (${station.job})` : ''}`;
    return labelOf(id);
  };
  const messageLines = String(body.text).split('\n');
  const long = body.text.length > 360 || messageLines.length > 4;
  const expanded = expandedHandoff === current.id;
  const message = !long || expanded ? body.text : messageLines.length > 4 ? messageLines.slice(0, 4).join('\n') : `${body.text.slice(0, 357)}…`;
  put(panel, `<button type="button" class="handoff-close" aria-label="Close hand-off details">Close</button><h2>${type} details</h2>
    <dl><dt>Type</dt><dd>${type}</dd><dt>From</dt><dd>${h(endpoint(from))}</dd><dt>To</dt><dd>${h(endpoint(to))}</dd><dt>Time</dt><dd>${h(time)}</dd>${current.ticket ? `<dt>Ticket</dt><dd>${h(current.ticket)}</dd>` : ''}</dl>
    <h3>Message</h3>${body.missing ? `<p class="handoff-unavailable">${h(body.text)}${body.topic ? ` Topic: ${h(body.topic)}` : ''}</p>` : `<p class="handoff-message">${h(message)}</p>`}${long && !body.missing ? `<button type="button" class="handoff-expand" data-handoff-show-all="${h(current.id)}">${expanded ? 'Show less' : 'Show all'}</button>` : ''}
    ${records.length > 1 ? `<h3>Hand-offs (${records.length})</h3><ol>${records.map(m => `<li><time${m.at ? ` datetime="${h(new Date(m.at).toISOString())}"` : ''}>${h(m.at ? new Date(m.at).toLocaleString() : 'Unknown')}</time> — ${h(endpoint(m.originalFrom || m.from, m.ticket))} → ${h(endpoint(m.originalTo || m.to, m.ticket))}${m.ticket ? ` · ${h(m.ticket)}` : ` · ${h(/^send-/i.test(m.topic || '') ? 'Message' : m.topic || 'Message')}`}</li>`).join('')}</ol>` : ''}`);
  panel.hidden = false;
}

function drawInspector(d, now) {
  const s = agentNow(selected);
  if (!s) { put($('insp-head'), '<h2 class="insp-name">No agent selected</h2><p class="insp-sub">Pick one to control it.</p>'); put($('insp-feed'), ''); put($('dock'), ''); return; }
  const tabButtons = `<div class="insp-tabs" role="tablist" aria-label="Agent details"><button type="button" role="tab" class="insp-tab${inspectorTab === 'overview' ? ' active' : ''}" aria-selected="${inspectorTab === 'overview'}" data-inspector-tab="overview">Overview</button><button type="button" role="tab" class="insp-tab${inspectorTab === 'session' ? ' active' : ''}" aria-selected="${inspectorTab === 'session'}" data-inspector-tab="session">Session</button></div>`;
  if (s.seat) {
    const seatMoves = view.list.filter(m => m.from === s.id || m.to === s.id).slice(0, 8);
    const seatTrace = [...(d.liveTrace?.[s.id] || liveTrace[s.id] || (s.session ? liveTrace[s.session] : null) || [])].slice(0, 15);
    const seatFailures = s.recentFailures || [];
    const seatOverview = `<div class="card-badges"><span class="pill ${s.working ? 'info' : 'neutral'}">${s.working ? 'Working' : 'Done'}</span><span class="pill neutral">${h(s.stage)}</span></div>
      <div class="kpi-grid"><div class="kpi"><span class="kpi-label">Context used</span><span class="kpi-val">not known</span><span class="kpi-foot">session tokens not reported</span></div><div class="kpi"><span class="kpi-label">New tokens today</span><span class="kpi-val">not known</span><span class="kpi-foot">not known</span></div></div>
      <div class="insp-now"><div class="section-kicker">Current work</div><p>${s.nowDoing ? h(s.nowDoing.label) : 'not known'}</p><div class="insp-meta-row"><span>Working directory: not known</span><span>Active sessions: not known</span><span>Queued inbox: not known</span></div></div>
      <div class="insp-now"><div class="section-kicker">Agent details</div><p>Model: ${h(s.model || 'not known')}</p><p>Project: ${h(s.workspace || 'not known')}</p><p>Ticket: ${h(s.ticket || 'not known')}</p><p>Stage: ${h(s.stage || 'not known')}</p></div>
      <div class="insp-disclosure"><strong>Live trace (${seatTrace.length})</strong>${seatTrace.map(t => `<div class="trace-row"><span class="trace-age">${h(ago(t.at, now))}</span><span class="pill ${h(t.tone || 'neutral')}">${h(t.badge)}</span><span class="trace-txt">${h(t.text)}</span></div>`).join('') || '<p class="sub-note">not known</p>'}</div>
      <div class="insp-disclosure"><strong>Recent failures (${seatFailures.length})</strong>${seatFailures.map(f => `<div class="trace-row"><span class="trace-age">${f.at ? h(ago(f.at, now)) : ''}</span><span class="pill crit">${h(f.source)}</span><span class="trace-txt">${h(f.ticket ? `${f.ticket}: ${f.text}` : f.text)}</span></div>`).join('') || '<p class="sub-note">not known</p>'}</div>
      <div class="insp-disclosure"><strong>Recent work</strong>${seatMoves.map(m => `<div class="ev-item"><div class="ev-top"><span>${m.from === s.id ? `→ ${partyInline(m.to)}` : `← ${partyInline(m.from)}`}</span><span>${h(ago(m.at, now))}</span></div><div class="ev-text">${h(m.text)}</div></div>`).join('') || '<p class="sub-note">No hand-offs yet.</p>'}</div>`;
    put($('insp-head'), `<div class="insp-title-row"><div class="insp-identity">${face(s, 'insp-avatar')}<div><div class="insp-title-line"><h2 class="insp-name">${h(s.name)}</h2><span class="agent-job">${h(s.job)}</span></div><div class="insp-sub">${h(s.model || 'not known')}</div></div></div></div>${tabButtons}<p class="insp-sub">Project: ${h(s.workspace || 'not known')} · Ticket: ${h(s.ticket || 'not known')} · Stage: ${h(s.stage || 'not known')}</p>`);
    putInspectorFeed(inspectorTab === 'session' ? renderInspectorSession(s) : `${seatOverview}${s.session ? '<button type="button" class="link" data-do="read">Read its conversation</button>' : ''}`);
     put($('dock'), `<div class="action-group"><div class="section-kicker"><span>Actions</span></div><p class="action-disabled-reason">Unavailable for ticket seats</p><div class="action-grid">${ACTIONS.filter(a => a.id !== 'stop').map(a => `<button type="button" class="act-btn ${a.cls || ''}" disabled title="This action is unavailable for a ticket seat"><span>${h(a.label)}</span></button>`).join('')}${s.session && s.working ? `<button type="button" class="act-btn stop" data-do="stop" data-stop-session="${h(s.session)}"><span>Stop this turn</span></button>` : ''}</div></div>`);
    return;
  }
  const pct = used(s), full = pct !== null && pct >= 100, said = answers.get(s.id), list = view.list.filter(m => m.from === s.id || m.to === s.id).slice(0, 8);
  const trace = [...(d.liveTrace?.[s.id] || liveTrace[s.id] || (s.session ? liveTrace[s.session] : null) || [])].slice(0, 15);
  const qItems = queuedItems[s.id] || [];
  const hint = fixHint(s.issue?.text || (full ? 'Context full' : ''), s);
  const issueJob = s.issue?.ticket
    ? `Job: ${s.issue.ticket}${s.issue.ticketText ? ` — ${s.issue.ticketText}` : ''}`
    : (s.issue?.sessionId ? `Session: ${s.issue.sessionId}` : '');
  const errorBox = s.issue || full ? `<div class="insp-error ${s.issue ? 'crit' : 'warn'}" role="status">
    <div class="insp-error-head"><span>${h(s.issue?.text || `${pct}% context used`)}</span>${s.issue?.at ? `<span class="age" title="${h(clock(s.issue.at))}">${h(ago(s.issue.at, now))}</span>` : ''}</div>
    ${issueJob ? `<div class="insp-error-job">${h(issueJob)}</div>` : ''}
    ${s.issue?.raw && s.issue.raw !== s.issue.text ? `<details class="raw-err"><summary>Details (${h(s.issue.source)})</summary><pre class="raw-err-pre">${h(s.issue.raw)}</pre></details>` : ''}
    ${hint ? `<div class="fix-row"><button type="button" class="key fix-btn" data-do="${h(hint.action)}">${h(hint.label)}</button><span class="fix-why">${h(hint.why)}</span></div>` : ''}
  </div>` : '';
  const nowBox = s.working || s.activeCount > 1 || s.queuedCount > 0 ? `<div class="insp-now">
    ${s.working && s.nowDoing ? `<div class="insp-now-line"><span class="pill info">Now doing</span><span>${h(s.nowDoing.label)}</span><span class="age">${s.nowDoing.at ? h(ago(s.nowDoing.at, now)) : ''}</span></div>` : ''}
    <div class="insp-meta-row">
      ${s.cwd ? `<span class="mono">${h(shortDir(s.cwd))}</span>` : ''}
      ${s.activeCount > 1 ? `<span>${s.activeCount} active sessions</span>` : ''}
      ${s.queuedCount > 0 ? `<span>${s.queuedCount} queued in inbox</span>` : ''}
    </div>
  </div>` : '';
  put($('insp-head'), `<div class="insp-title-row"><div class="insp-identity">${face(s, 'insp-avatar')}<div><div class="insp-title-line"><h2 class="insp-name">${h(s.name)}</h2>${s.job ? ` <span class="agent-job">${h(s.job)}</span>` : ''}</div><div class="insp-sub">${h(modelOf(s))} · ${h(ago(s.activityAt || s.lastAt, now))}</div></div></div></div>${tabButtons}
    <div class="card-badges">${pills(s)}<span class="pill neutral">${COLUMNS.find(c => c.id === s.column).name}</span>${s.lane ? `<span class="pill neutral mono">${h(s.lane)}</span>` : ''}</div>
    ${errorBox}${nowBox}
    <div class="kpi-grid"><div class="kpi"><span class="kpi-label">Context used</span><span class="kpi-val${full ? ' crit' : pct !== null && pct >= 80 ? ' warn' : ''}">${pct === null ? 'unknown' : `${pct}%`}</span>${bar(pct)}<span class="kpi-foot">${pct === null ? 'session tokens not reported' : full ? `<strong>${pct - 100}% over the limit</strong>` : `of ${compact(s.limit)} tokens`}</span></div>
      <div class="kpi"><span class="kpi-label">New tokens today</span><span class="kpi-val">${s.today === null ? '–' : compact(s.today)}</span><span class="kpi-foot">${s.today === null ? 'not known' : 'from Token Ledger'}</span></div></div>`);

  const traceHtml = trace.length ? `<details class="insp-disclosure" open><summary>Live trace (${trace.length})</summary><div class="trace-list">${trace.map(t => `<div class="trace-row"><span class="trace-age">${h(ago(t.at, now))}</span><span class="pill ${t.tone || 'neutral'}">${h(t.badge)}</span><span class="trace-txt" title="${h(t.text)}">${h(t.text)}</span></div>`).join('')}</div></details>` : '';
  const queuedHtml = qItems.length ? `<details class="insp-disclosure"><summary>Queued inbox (${qItems.length})</summary><div class="trace-list">${qItems.map(q => `<div class="ev-item"><div class="ev-top"><span>${h(q.from)}</span><span>${q.at ? h(ago(q.at, now)) : ''}</span></div><div class="ev-text">${h(q.text)}</div></div>`).join('')}</div></details>` : '';
  const pastHtml = s.recentFailures?.length ? `<details class="insp-disclosure"><summary>Recent failures (${s.recentFailures.length})</summary><div class="trace-list">${s.recentFailures.map(f => `<div class="trace-row"><span class="trace-age">${f.at ? h(ago(f.at, now)) : ''}</span><span class="pill crit">${h(f.source)}</span><span class="trace-txt" title="${h(f.raw)}">${h(f.ticket ? `${f.ticket}: ${f.text}` : f.text)}</span></div>`).join('')}</div></details>` : '';

  putInspectorFeed(inspectorTab === 'session' ? renderInspectorSession(s) : `<div class="section-kicker"><span>Recent work</span><span class="insp-feed-links"><button type="button" class="link" id="do-chat" data-open-chat="${h(s.id)}">Open in Assistant</button><button type="button" class="link" id="do-read" data-do="read">Read its conversation</button></span></div>
    ${said ? `<div class="ev-item reply"><div class="ev-top"><span>${said.waiting ? `${h(HUMAN_NAME)} asked` : 'Latest reply'}</span><span>${clock(said.at)}</span></div><div class="ev-text" id="answer">${h(said.text)}</div></div>` : ''}
    ${traceHtml}${queuedHtml}${pastHtml}
    ${list.map(m => `<div class="ev-item"><div class="ev-top"><span>${m.from === s.id ? `→ ${partyInline(m.to)}` : `← ${partyInline(m.from)}`}</span><span>${h(ago(m.at, now))}</span></div><div class="ev-text">${h(m.text)}</div></div>`).join('') || (trace.length || pastHtml ? '' : '<p class="sub-note">No hand-offs yet.</p>')}`);
  put($('dock'), ['Quick ask', 'Interact', 'Lifecycle'].map(group => `<div class="action-group"><div class="section-kicker"><span>${group}</span></div><div class="action-grid${group === 'Quick ask' ? ' quad' : ''}">${ACTIONS.filter(a => a.group === group).map(a => `<button type="button" class="act-btn ${a.cls || ''}${a.id === 'clear' && full ? ' recommended' : ''}" id="do-${a.id}" data-do="${a.id}" aria-keyshortcuts="${a.k}" ${lights.has(`${s.id}:${a.id}`) ? `data-state="${lights.get(`${s.id}:${a.id}`)}"` : ''}><span>${a.id === 'bench' && !s.on ? 'Unbench' : a.label}</span><kbd>${a.k}</kbd></button>`).join('')}</div></div>`).join(''));
}

function putInspectorFeed(html) {
  const feed = $('insp-feed');
  const oldLog = feed.querySelector('.insp-session-log');
  const oldInput = feed.querySelector('[data-inspector-message-input]');
  let restoreFocus = restoreInspectorDraftFocus && inspectorDrafts.get(selected)?.restoreFocus;
  if (oldInput) {
    const id = oldInput.dataset.inspectorMessageInput;
    if (inspectorClearDrafts.delete(id)) restoreFocus = false;
    else {
      const draft = inspectorDrafts.get(id) || {};
      restoreFocus = restoreFocus && draft.restoreFocus;
      inspectorDrafts.set(id, {
        ...draft, text: oldInput.value, start: oldInput.selectionStart, end: oldInput.selectionEnd,
        focused: document.activeElement === oldInput,
      });
    }
  }
  const top = oldLog?.scrollTop || 0;
  const following = oldLog ? oldLog.scrollHeight - oldLog.scrollTop - oldLog.clientHeight < 80 : true;
  // put() can refocus the replacement textarea before its value and saved selection are restored.
  const savedDrafts = new Map([...inspectorDrafts].map(([id, draft]) => [id, { ...draft }]));
  put(feed, html);
  for (const [id, draft] of savedDrafts) inspectorDrafts.set(id, draft);
  const log = feed.querySelector('.insp-session-log');
  if (log) {
    const sameSession = oldLog && oldLog.dataset?.sessionId === log.dataset?.sessionId;
    log.scrollTop = sameSession ? (following ? log.scrollHeight : top) : log.scrollHeight;
  }
  const input = feed.querySelector('[data-inspector-message-input]');
  const draft = input && inspectorDrafts.get(input.dataset.inspectorMessageInput);
  if (input && draft) {
    const shouldFocus = draft.focused || restoreFocus;
    if (shouldFocus && document.activeElement !== input) input.focus({ preventScroll: true });
    input.value = draft.text || '';
    if (shouldFocus) {
      if (restoreFocus) {
        draft.restoreFocus = false;
      }
      input.setSelectionRange?.(draft.start ?? input.value.length, draft.end ?? input.value.length);
      inspectorDrafts.set(input.dataset.inspectorMessageInput, {
        ...draft, text: input.value, start: input.selectionStart, end: input.selectionEnd,
        focused: true, restoreFocus: false,
      });
    }
  } else if (input && inspectorClearDrafts.delete(input.dataset.inspectorMessageInput)) {
    input.value = '';
  }
  restoreInspectorDraftFocus = false;
}

function inspectorMessageForm(s) {
  const draft = inspectorDrafts.get(s.id);
  const error = inspectorSendErrors.get(s.id);
  const sending = inspectorSending.has(s.id);
  return `<form class="insp-message-form" data-inspector-message="${h(s.id)}"><label for="inspector-message">Message ${h(s.name)}</label><textarea id="inspector-message" name="message" rows="2" required data-inspector-message-input="${h(s.id)}"${sending ? ' disabled' : ''}>${h(draft?.text || '')}</textarea><button type="submit" class="act-btn"${sending ? ' disabled' : ''}>${sending ? 'Sending…' : 'Send'}</button>${error ? `<p class="insp-send-error" role="status">${h(error)}</p>` : ''}</form>`;
}

function renderInspectorSession(s) {
  const session = s.session || '';
  const openCode = Boolean(session && !String(session).includes(':') && /^[A-Za-z0-9_-]+$/.test(session));
  const inbox = !s.seat;
  let body = '';
  if (!session) body = `<p class="sub-note">No session is available for this agent.</p>${inbox ? `<button type="button" class="link" data-open-chat="${h(s.id)}">Open in Assistant</button>${inspectorMessageForm(s)}` : '<p class="sub-note">This ticket session is read-only; a message to the agent goes to its other inbox.</p>'}`;
  else {
    let cache = inspectorSessions.get(session);
    if (!cache) { cache = { loading: false, items: [], error: '', nextRead: 0 }; inspectorSessions.set(session, cache); }
    if (A.mayReadSession(cache, Date.now(), inspectorTab === 'session', SAMPLE)) {
      cache.loading = true;
      cache.nextRead = Date.now() + 5000;
      load(`/api/sessions/${encodeURIComponent(session)}/messages`).then(r => {
        const current = inspectorSessions.get(session);
        if (!current) return;
        current.loading = false;
        current.error = r.error || '';
        if (r.data) current.items = A.richMessages(r.data);
        draw();
      });
    }
    if (SAMPLE && !cache.items.length) cache.loading = false;
    const transcript = cache.items.length
      ? renderInspectorMessages(cache.items, s.id)
      : cache.loading ? '<p class="sub-note">Loading…</p>' : cache.error ? `<div class="insp-session-unavailable"><p role="status">This session is unavailable.</p><details><summary>Details</summary><pre>${h(cache.error)}</pre></details></div>` : '<p class="sub-note">No messages in this session yet.</p>';
    const helm = openCode ? `<a class="link" href="${HELM_BASE}${encodeURIComponent(session)}" target="_blank" rel="noopener noreferrer">Open in Helm</a>` : `<span class="sub-note">Helm shows OpenCode sessions only.</span>${inbox ? `<button type="button" class="link" data-open-chat="${h(s.id)}">Open in Assistant</button>` : ''}`;
    body = `<div class="insp-session-tools">${helm}</div><div class="insp-session-log" data-session-id="${h(session)}" role="log" aria-live="polite">${transcript}</div>${inbox ? inspectorMessageForm(s) : '<p class="sub-note">This ticket session is read-only; a message to the agent goes to its other inbox.</p>'}`;
  }
  return `<div class="section-kicker"><span>Session</span></div>${body}`;
}

let down = false;
addEventListener('pointerdown', () => { down = true; });
addEventListener('pointerup', () => {
  setTimeout(() => { down = false; }, 0);
  if (topoPanStart) {
    topoPanStart = null;
    $('topo')?.classList?.remove('panning');
    setTimeout(() => { topoPanMoved = false; }, 0);
  }
});
addEventListener('pointercancel', () => {
  down = false;
  if (topoPanStart) {
    topoPanStart = null;
    $('topo')?.classList?.remove('panning');
    topoPanMoved = false;
  }
});
function draw() {
  // A redraw between mouse down and mouse up would swallow the click.
  if (down) return void setTimeout(draw, 150);
  const now = Date.now(), d = effectiveData(), all = stations(d, now), list = moves(d);
  const seatsByTicketRole = new Map(all.filter(s => s.seat).map(s => [`${s.ticket}:${s.name}`, s]));
  const finishedAt = t => {
    const hop = t.hops?.at(-1);
    const value = t.finished_at || t.completed_at || t.closed_at || t.updated_at || hop?.finished || hop?.ended_at;
    return typeof value === 'number' ? value : Date.parse(value || '') || 0;
  };
  const visibleTicketIds = new Set((d.tickets || []).filter(t => ['open', 'blocked'].includes(t.state) || (t.state === 'done' && finishedAt(t) > 0 && now - finishedAt(t) <= 30 * 60_000)).map(t => String(t.id)));
  const ticketMoves = list.filter(m => m.kind !== 'ticket' || visibleTicketIds.has(String(m.ticket))).map(m => {
    if (m.kind !== 'ticket') return m;
    const from = seatsByTicketRole.get(`${m.ticket}:${m.from}`);
    const to = seatsByTicketRole.get(`${m.ticket}:${m.to}`);
    const sourceExists = m.from === HUMAN || view?.all.some(s => s.id === m.from);
    return { ...m, originalFrom: m.from, originalTo: m.to, from: from?.id || (sourceExists ? m.from : HUMAN), to: to?.id || m.to, sender: m.sender };
  });
  const links = lines(ticketMoves, now);
  view = { all, list, links, detailLinks: lines(ticketMoves, now, true), shown: filterStations(filter.show, all, links, now, d), d };
  if (!all.some(s => s.id === selected)) selected = (view.shown.find(condition) || view.shown.find(s => s.state === 'working') || view.shown[0] || all[0])?.id ?? null;
  for (const t of document.querySelectorAll('.tab')) { t.classList.toggle('active', t.dataset.view === page); t.setAttribute('aria-pressed', t.dataset.view === page); }
  for (const v of VIEWS) $(`view-${v}`).classList.toggle('active', v === page);
  if ($('ro-badge')) $('ro-badge').hidden = !(controllerMeta.readOnly && !SAMPLE);
  $('test-mode').setAttribute('aria-checked', String(SAMPLE));
  $('test-mode').textContent = `Test mode: ${SAMPLE ? 'On' : 'Off'}`;
  $('test-banner').textContent = 'TEST MODE — Made-up agents only. Nothing is sent or read from fleet-api.';
  $('test-banner').hidden = !SAMPLE;
  drawQuotaStrip(d);
  drawTriage(d, now); drawInspector(d, now);
  assistant.syncStations(all, now);
  if (page === 'board') drawBoard(now); else if (page === 'topology') drawTopology(); else drawActivity(d, now);
  drawHandoffDetail();
  // Only a hand-off that arrived since the last look gets a pulse; the first look is history.
  if (seen) for (const m of list) if (!seen.has(m.id)) pulse(m);
  seen = new Set(list.map(m => m.id));
}

function scheduleDraw() {
  if (drawTimer) return;
  drawTimer = setTimeout(() => { drawTimer = null; if (view) draw(); }, 250);
}

function agentFromSession(sid) {
  if (!sid) return null;
  const ctxHit = (data.context || []).find(c => c.session_id === sid);
  if (ctxHit) return ctxHit.agent;
  for (const d of data.drivers || []) {
    const s = (d.sessions || []).find(x => x.id === sid);
    if (s) {
      const tm = /^inbox-([A-Za-z0-9][\w.-]{0,63})$/.exec(String(s.title || '').trim());
      if (tm) return tm[1];
      if (s.agent && !(d.name === 'agy' && ['agy', 'gemini'].includes(s.agent))) return s.agent;
    }
  }
  const actHit = (data.activeSessions || []).find(s => s.id === sid);
  if (actHit) {
    const tm = /^inbox-([A-Za-z0-9][\w.-]{0,63})$/.exec(String(actHit.title || '').trim());
    if (tm) return tm[1];
    if (actHit.agent && !(actHit.driver === 'agy' && ['agy', 'gemini'].includes(actHit.agent))) return actHit.agent;
  }
  const lchHit = (data.launches || []).find(l => l.session_id === sid && l.agent);
  if (lchHit) return lchHit.agent;
  const m = /^ses_([A-Za-z0-9][\w.-]{0,63})_inbox/.exec(sid);
  return m ? m[1] : null;
}

function pushTrace(key, entry) {
  if (!key) return;
  const list = (liveTrace[key] ||= []);
  if (list[0] && list[0].text === entry.text && Math.abs(list[0].at - entry.at) < 1500) return;
  list.unshift(entry);
  if (list.length > 25) list.length = 25;
}

function setActivity(agent, sid, entry) {
  if (agent) liveActivity[agent] = entry;
  if (sid) liveActivity[sid] = entry;
}

function toolDetail(inp) {
  if (!inp || typeof inp !== 'object') return '';
  const raw = inp.toolSummary || inp.command || inp.filePath || inp.path || inp.TargetFile || inp.pattern || inp.query || inp.code || '';
  return (String(raw).split('\n').find(l => l.trim()) || '').trim().slice(0, 72);
}

function ingestEvent(ev) {
  if (!ev || typeof ev !== 'object') return;
  if (typeof ev.n === 'number') sseHead = Math.max(sseHead, ev.n);
  const at = typeof ev.at === 'number' ? ev.at : Date.now();
  const payload = ev.data && typeof ev.data === 'object' ? ev.data : ev;
  const type = payload.type;
  const inner = payload.data && typeof payload.data === 'object' ? payload.data : {};
  const sid = payload.sessionID || inner.sessionID || null;
  const cwd = payload.location?.directory || null;
  const resolved = agentFromSession(sid);
  const agent = resolved || (inner.agent && !(payload.driver === 'agy' && ['agy', 'gemini'].includes(inner.agent)) ? inner.agent : null);
  if (!type) return;

  if (type === 'session.tool.input.started' && inner.id && inner.name) {
    toolNames.set(inner.id, inner.name);
    if (toolNames.size > 400) toolNames.delete(toolNames.keys().next().value);
    setActivity(agent, sid, { label: `${inner.name}…`, at, cwd, kind: 'tool' });
    return;
  }
  if (type === 'session.tool.called') {
    const tool = toolNames.get(inner.id) || inner.name || 'tool';
    const detail = toolDetail(inner.input);
    const label = detail ? `${tool}: ${detail}` : tool;
    setActivity(agent, sid, { label, at, cwd, kind: 'tool' });
    pushTrace(agent || sid, { at, badge: tool, text: detail || tool, cwd: shortDir(cwd) });
    if (agent && sid) pushTrace(sid, { at, badge: tool, text: detail || tool, cwd: shortDir(cwd) });
    return;
  }
  if (type === 'session.tool.success') {
    const cur = (agent && liveActivity[agent]) || (sid && liveActivity[sid]);
    if (cur) cur.at = at;
    return;
  }
  if (type === 'session.reasoning.started' || type === 'session.reasoning.delta') {
    const cur = (agent && liveActivity[agent]) || (sid && liveActivity[sid]);
    if (!cur || cur.kind === 'reasoning' || at - cur.at > 8000) {
      setActivity(agent, sid, { label: 'reasoning', at, cwd: cwd || cur?.cwd || null, kind: 'reasoning' });
    }
    return;
  }
  if (type === 'session.text.started' || type === 'session.text.delta') {
    const cur = (agent && liveActivity[agent]) || (sid && liveActivity[sid]);
    if (!cur || cur.kind === 'text' || cur.kind === 'reasoning' || at - cur.at > 8000) {
      setActivity(agent, sid, { label: 'writing reply', at, cwd: cwd || cur?.cwd || null, kind: 'text' });
    }
    return;
  }
  if (type === 'session.step.started') {
    const cur = (agent && liveActivity[agent]) || (sid && liveActivity[sid]);
    setActivity(agent, sid, { label: cur?.label || 'running step', at, cwd: cwd || cur?.cwd || null, kind: cur?.kind || 'step' });
    pushTrace(agent || sid, { at, badge: 'step', text: `step started${cwd ? ` (${shortDir(cwd)})` : ''}` });
    return;
  }
  if (type === 'session.execution.failed' || type === 'session.step.failed') {
    const msg = inner.error?.message || inner.error?.type || payload.error?.message || 'execution failed';
    if (sid) liveSessionErrors[sid] = { at, message: msg, type: inner.error?.type || type, agent };
    pushTrace(agent || sid, { at, badge: 'error', tone: 'crit', text: msg });
    return;
  }
  if (type === 'session.execution.ended' || type === 'session.execution.succeeded' || type === 'driver.idle') {
    if (agent) delete liveActivity[agent];
    if (sid) delete liveActivity[sid];
    pushTrace(agent || sid, { at, badge: 'done', tone: 'ok', text: 'turn ended' });
    return;
  }
  if (type === 'driver.status') {
    const su = inner.sessionUpdate;
    if (su === 'tool_call' || su === 'tool_call_update') {
      const name = inner.name || inner.kind || 'tool';
      const arg = inner.args?.toolSummary || inner.title || payload.text || inner.args?.CommandLine || inner.args?.Path || inner.args?.TargetFile || '';
      const shortArg = String(arg).trim().split('\n')[0].slice(0, 72);
      const label = !shortArg ? name : (shortArg.toLowerCase().includes(name.toLowerCase()) ? shortArg : `${name}: ${shortArg}`);
      setActivity(agent, sid, { label, at, cwd, kind: 'tool' });
      if (su === 'tool_call') pushTrace(agent || sid, { at, badge: name, text: shortArg || name });
    } else if (su === 'agent_thought_chunk') {
      const cur = (agent && liveActivity[agent]) || (sid && liveActivity[sid]);
      if (!cur || cur.kind === 'reasoning' || at - cur.at > 8000) {
        setActivity(agent, sid, { label: 'reasoning', at, cwd: cwd || cur?.cwd || null, kind: 'reasoning' });
      } else {
        cur.at = at;
      }
    } else if (su === 'agent_message_chunk') {
      const cur = (agent && liveActivity[agent]) || (sid && liveActivity[sid]);
      if (!cur || cur.kind === 'text' || cur.kind === 'reasoning' || at - cur.at > 8000) {
        setActivity(agent, sid, { label: 'writing reply', at, cwd: cwd || cur?.cwd || null, kind: 'text' });
      }
    }
  }
}

function connectEvents() {
  if (SAMPLE || typeof EventSource !== 'function' || sseSource) return;
  try {
    sseSource = new EventSource(`/api/events${sseHead ? `?since=${sseHead}` : ''}`);
    sseSource.onmessage = e => {
      try {
        const ev = JSON.parse(e.data);
        ingestEvent(ev);
        const t = ev?.data?.type;
        if (t && !t.endsWith('.delta') && t !== 'driver.delta') scheduleDraw();
      } catch { /* ignore malformed event */ }
    };
  } catch { /* SSE optional */ }
}

function pulse(m) {
  if (!m || calm.matches) return;
  if (page === 'topology') {
    const key = m.key || `${m.from}>${m.to}>${m.kind}${m.ticket ? `>${m.ticket}` : ''}`;
    const line = $('topo').querySelector(`.t-edge[data-key="${CSS.escape(key)}"]`)
      || $('topo').querySelector(`.t-edge[data-raw-key="${CSS.escape(key)}"]`);
    if (!line) return;
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('class', 't-pulse'); p.setAttribute('pathLength', '100'); p.setAttribute('d', line.getAttribute('d'));
    line.after(p); setTimeout(() => p.remove(), 1500);
  } else if (page === 'board') {
    const el = $('board').querySelector(`[data-agent="${CSS.escape(m.to)}"]`);
    el?.classList.add('lit'); setTimeout(() => el?.classList.remove('lit'), 1200);
  }
}

function extractMessageActivity(msgs, now, fallbackAt) {
  let foundErr = null, okAt = 0, nowLabel = null, nowAt = 0;
  for (const m of msgs) {
    const t = m.time?.completed || m.time?.created || fallbackAt || 0;
    if (!foundErr && !okAt) {
      if ((m.type === 'idle' && (m.outcome === 'failed' || m.error)) || m.failed || m.error) {
        foundErr = { at: t || now, type: m.error?.type || 'error', message: m.error?.message || m.text || 'Turn failed' };
      } else if ((m.role === 'assistant' || m.type === 'assistant') && (m.text || (Array.isArray(m.content) && m.content.some(p => p.type === 'text' && p.text)))) {
        okAt = t || now;
      }
    }
    if (!nowLabel && (m.role === 'assistant' || m.type === 'assistant') && Array.isArray(m.content)) {
      const tools = m.content.filter(c => c && c.type === 'tool');
      const lastTool = tools.at(-1);
      if (lastTool) {
        const tool = lastTool.name || lastTool.tool || 'tool';
        const arg = toolDetail(lastTool.state?.input || lastTool.input);
        nowLabel = arg ? `${tool}: ${arg}` : tool;
        nowAt = t;
      } else if (m.content.some(c => c && c.type === 'text' && c.text?.trim())) {
        nowLabel = 'writing reply';
        nowAt = t;
      } else if (m.content.some(c => c && c.type === 'reasoning')) {
        nowLabel = 'reasoning';
        nowAt = t;
      }
    }
    if (!nowLabel && (m.role === 'user' || m.type === 'user')) {
      const parsed = parseInboxItem({ id: m.id, time: m.time, payload: { text: m.text || (Array.isArray(m.content) ? m.content.filter(c => c.type === 'text').map(c => c.text).join('\n') : '') } });
      if (parsed?.topic || parsed?.firstLine) {
        nowLabel = parsed.topic || parsed.firstLine;
        nowAt = t;
      }
    }
  }
  return { foundErr, okAt, nowLabel, nowAt };
}

async function enrichLiveDetails(now) {
  if (SAMPLE) return;
  const targets = new Map();
  for (const c of data.context || []) {
    if (!c.session_id || c.agent === HUMAN) continue;
    if (c.agent === selected || !c.idle || (c.last_at && now - Date.parse(c.last_at) < 2 * 3600_000)) {
      targets.set(c.session_id, { sid: c.session_id, agent: c.agent, working: !c.idle, stamp: c.last_at || '' });
    }
  }
  for (const s of data.activeSessions || []) {
    if (!s.id) continue;
    const ag = agentFromSession(s.id);
    if (!ag || ag === HUMAN) continue;
    targets.set(s.id, { sid: s.id, agent: ag, working: s.state === 'working', stamp: String(s.time?.updated || s.time?.busy || '') });
  }
  await Promise.all([...targets.values()].slice(0, 10).map(async t => {
    const prev = checkedMsgs.get(t.sid);
    if (prev && prev.stamp === t.stamp && (!t.working || now - prev.at < 4500)) return;
    checkedMsgs.set(t.sid, { stamp: t.stamp, at: now });
    const r = await load(`/api/sessions/${encodeURIComponent(t.sid)}/messages`);
    if (!r.data) return;
    const info = extractMessageActivity(r.data, now, Date.parse(t.stamp) || 0);
    if (info.foundErr) liveSessionErrors[t.sid] = { ...info.foundErr, agent: t.agent };
    else delete liveSessionErrors[t.sid];
    liveSessionDetails[t.sid] = info;
  }));

  const namedAgents = new Set((data.agents || []).map(a => a.agent));
  const inboxTargets = new Set([
    ...(namedAgents.has(selected) ? [selected] : []),
    ...(data.context || []).filter(c => !c.idle && namedAgents.has(c.agent)).map(c => c.agent),
    ...(data.activeSessions || []).filter(s => s.state === 'working').map(s => agentFromSession(s.id)).filter(agent => namedAgents.has(agent)),
  ]);
  await Promise.all([...inboxTargets].slice(0, 5).map(async ag => {
    const prev = checkedInboxes.get(ag) || 0;
    if (now - prev < 10_000) return;
    checkedInboxes.set(ag, now);
    const r = await load(`/api/agents/${encodeURIComponent(ag)}/inbox`);
    if (!r.data) return;
    queuedCounts[ag] = r.data.length;
    queuedItems[ag] = r.data.slice(0, 6).map(it => {
      const p = parseInboxItem(it);
      return { from: p?.sender || 'inbox', text: p?.firstLine || '(message)', at: p?.at || it.time?.created || 0 };
    });
  }));
}

let refreshSeq = 0, bootDone = false;
async function refresh() {
  const seq = ++refreshSeq;
  if (SAMPLE) {
    const { sample, sampleConversation } = await import('./controller-sample.js');
    if (seq !== refreshSeq) return;
    sampleConvos = sampleConversation;
    if (!data.agents) data = sample();
    $('connection').textContent = 'Sample data';
  } else {
    if (!bootDone) {
      bootDone = true;
      const [meta, recent] = await Promise.all([load('/controller-meta'), load('/api/events-recent')]);
      if (meta.body) controllerMeta = meta.body;
      if (recent.events) {
        sseHead = recent.head || 0;
        for (const ev of recent.events) ingestEvent(ev);
      }
      connectEvents();
    }
    const health = await load('/api/health'), c = connectionText(health);
    const got = await Promise.all(Object.entries(SOURCES).map(async ([n, path]) => [n, await load(path)]));
    if (seq !== refreshSeq) return;
    errors = got.filter(([, r]) => r.error).map(([n]) => n);
    data.aTeamAvailable = !got.find(([n]) => n === 'aTeam')?.[1]?.error;
    // A failed read keeps the last good rows, so a blip does not empty the board.
    for (const [n, r] of got) if (r.data) {
      data[n] = r.data;
      if (r.session_id) data[`${n}SessionId`] = r.session_id;
      else if (n === 'inbox') delete data.inboxSessionId;
      if (r.work_errors) data.workLogErrors = r.work_errors;
      if (r.warnings) data.limitsWarnings = r.warnings;
      if (r.errors) data.limitsErrors = r.errors;
    }
    await enrichLiveDetails(Date.now());
    const part = c.state === 'online' && errors.length;
    $('api-dot').className = `dot ${c.state === 'offline' ? 'crit' : part || c.state === 'warn' ? 'warn' : 'ok'}`;
    $('connection').textContent = part ? `Connected, but could not read ${errors.join(', ')}` : c.text;
    $('connection').title = $('connection').textContent;
  }
  draw();
}

let timer = null;
function say(text) { $('said').textContent = text; $('said').classList.add('show'); clearTimeout(timer); timer = setTimeout(() => $('said').classList.remove('show'), 3500); }
const agentNow = id => view.all.find(s => s.id === id);
const answer = (agent, text, waiting = false) => { answers.set(agent, { text, waiting, at: Date.now() }); if (agent === selected) draw(); };
function light(key, state) {
  if (state) lights.set(key, state); else lights.delete(key);
  const agent = key.slice(0, key.lastIndexOf(':'));
  if (agent === selected) draw();
}

/** Send requests in order, stopping at the first failure. Lights the button and writes down the result. */
async function run(what, agent, id, requests) {
  if (controllerMeta.readOnly && !SAMPLE) {
    say('Read-only mode: live agents cannot be changed from here.');
    return { ok: false, error: 'read-only mode' };
  }
  const key = `${agent}:${id}`;
  if (lights.get(key) === 'busy') return null;
  light(key, 'busy');
  let r = { ok: true, body: {} };
  for (const q of requests) { r = SAMPLE ? { ok: true, body: {}, sample: true } : await A.send(q); if (!r.ok) break; }
  const result = r.sample ? 'Sample only: nothing was sent.' : r.ok ? 'Done' : r.error;
  did.unshift({ what, ok: r.ok, result, agent: agent === 'fleet' ? null : agent, at: Date.now() });
  light(key, r.ok ? 'done' : 'error');
  setTimeout(() => light(key, null), r.ok ? 1500 : 5000);
  say(r.ok ? (r.sample ? result : `${what}: done`) : `${what}: ${result}`);
  if (SAMPLE) draw(); else refresh();
  return r;
}

/** Follow a message's launch until the agent has replied, or for ten minutes. */
async function reply(agent, launch) {
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 3000));
    const r = await A.send({ method: 'GET', path: `/api/launches/${encodeURIComponent(launch)}` });
    const rec = r.body?.data;
    if (!rec || !A.FINAL.includes(rec.state)) continue;
    return answer(agent, rec.reply || `No reply: ${rec.error || rec.state}`);
  }
  answer(agent, 'No reply after 10 minutes. Its conversation may show why.');
}
async function talk(what, s, id, requests) {
  const r = await run(what, s.id, id, requests);
  if (!r) return;
  const launch = A.launchOf(r.body);
  answer(s.id, r.sample ? 'Sample only: nothing was sent.' : !r.ok ? r.error : launch ? 'Sent. Waiting for its reply…' : 'Sent.', true);
  if (launch) reply(s.id, launch);
}

const others = s => view.all.filter(o => !o.seat && o.id !== s.id && o.on && o.state !== 'down').map(o => ({ value: o.id, label: `${labelOf(o.id)} (${HEALTH[o.state].toLowerCase()})` }));
const DO = {
  async start(s) { await talk(`Start ${s.name}`, s, 'start', [A.ensure(s.id), A.message(s.id, A.RESUME)]); },
  async stop(s) {
    if (!s.session || !s.working) return say(`${s.name} is not working on anything right now.`);
    const a = await ask({ title: `Stop ${s.name}?`, text: 'This ends the turn it is on. Unsaved work in that turn may be lost, and a ticket waiting on it will be blocked.', actions: [{ id: 'stop', label: 'Stop it now', tone: 'stop' }] });
    if (a) await run(`Stop ${s.name}`, s.id, 'stop', [A.stop(s.session)]);
  },
  async message(s) {
    const live = s.lane === 'opencode' && s.working;
    const a = await ask({ title: `Message ${s.name}`, fields: [{ id: 'text', label: 'Message', required: true, rows: 5 }],
      actions: [{ id: 'queue', label: s.working ? 'Send after this turn' : 'Send', tone: 'go' }, ...(live ? [{ id: 'now', label: 'Send into this turn' }] : [])] });
    if (a) await talk(`Message ${s.name}`, s, 'message', [A.message(s.id, a.values.text, { now: a.action === 'now' })]);
  },
  async help(s) {
    const options = others(s);
    if (!options.length) return say('No other agent is available to help.');
    const t = (data.tickets || []).find(x => x.id === s.ticket);
    const a = await ask({ title: `Get help for ${s.name}`, fields: [
      { id: 'helper', label: 'Who should help', type: 'select', options },
      { id: 'problem', label: 'What is the problem', required: true, rows: 5, value: t?.error || '' }], actions: [{ id: 'send', label: 'Ask for help', tone: 'go' }] });
    if (!a) return;
    const { helper, problem } = a.values;
    const r = await run(`Ask ${helper} to help ${s.name}`, s.id, 'help', [A.message(helper, A.helpText(s.name, { problem, ticket: s.ticket }), { needs: ['input'], topic: `Help ${s.name}: ${problem.split('\n')[0]}` })]);
    if (r?.ok) answer(s.id, r.sample ? 'Sample only: nothing was sent.' : `Asked ${helper} to help.`);
  },
  async context(s) {
    const a = await ask({ title: `Add context for ${s.name}`, text: 'It is sent as a message and stays until its context is cleared.', fields: [
      { id: 'note', label: 'Note', rows: 5 }, { id: 'file', label: 'Text file', type: 'file', help: 'Up to 100 KB. The whole file is sent to the model.' }], actions: [{ id: 'send', label: 'Add', tone: 'go' }] });
    if (!a) return;
    const { note, file } = a.values;
    if (!note && !file) return say('Nothing to add: write a note or pick a file.');
    if (file && file.size > A.MAX_TEXT) return say('That file is over 100 KB.');
    const fileText = file ? await file.text() : null;
    if (fileText?.includes('\0')) return say('That is not a text file.');
    await talk(`Add context for ${s.name}`, s, 'context', [A.message(s.id, A.contextText({ note, fileName: file?.name, fileText }))]);
  },
  async model(s) {
    const got = SAMPLE ? { ok: true, body: { data: [] } } : await A.send({ method: 'GET', path: '/api/models' });
    const known = [...new Set([...view.all.map(x => x.model), ...(got.body?.data || []).map(m => `${m.providerID}/${m.id}`)])].filter(m => m.includes('/')).sort();
    const session = s.lane === 'opencode' && s.session;
    const a = await ask({ title: `Swap the model for ${s.name}`, text: `Now on ${s.model}. "From now on" saves it to its profile.${session ? '' : ' This lane cannot change model partway through a session.'}`,
      fields: [{ id: 'model', label: 'New model', type: 'list', options: known, required: true, help: 'provider/model. A paid model costs money on every turn.' }],
      actions: [...(session ? [{ id: 'session', label: 'This session only', tone: 'go' }] : []), { id: 'saved', label: 'From now on' }] });
    if (!a) return;
    const { model } = a.values;
    if (!/^[\w.-]+\/[\w.:/#-]+$/.test(model)) return say('Write the model as provider/model.');
    if (a.action === 'session') return void await run(`${s.name} to ${model}, this session`, s.id, 'model', [A.sessionModel(s.session, model)]);
    const p = SAMPLE ? { ok: true, body: { data: { version: '' } } } : await A.send({ method: 'GET', path: `/api/agents/${encodeURIComponent(s.id)}/profile` });
    if (!p.ok) return say(`Could not read its profile: ${p.error}`);
    await run(`${s.name} to ${model}, from now on`, s.id, 'model', [A.savedModel(s.id, p.body.data.version, model)]);
  },
  async clear(s) {
    const a = await ask({ title: `Clear ${s.name}'s context?`, text: `Its next message starts a fresh session${s.working ? ', once this turn ends' : ''}. The old conversation is kept, but it will not remember it.`, actions: [{ id: 'clear', label: 'Clear it', tone: 'stop' }] });
    if (!a) return;
    const r = await run(`Clear ${s.name}`, s.id, 'clear', [A.clear(s.id)]);
    if (r?.ok && !r.sample) answer(s.id, r.body.cleared ? 'Cleared. Its next message starts fresh.' : r.body.pending ? 'It is busy. It will be cleared when this turn ends.' : `Not cleared: ${r.body.reason || 'already fresh'}.`);
  },
  async bench(s) {
    if (!s.hasRole) return say(`${s.name} has no role to bench.`);
    const a = await ask({ title: `${s.on ? 'Bench' : 'Unbench'} ${s.name}?`, text: s.on ? `It stops being picked for ${s.job || s.role} work until you bring it back. A turn already running is not stopped.` : `It can be picked for ${s.job || s.role} work again.`, actions: [{ id: 'go', label: s.on ? 'Bench it' : 'Bring it back', tone: s.on ? 'stop' : 'go' }] });
    if (!a) return;
    const roles = SAMPLE ? { ok: true, body: { version: '' } } : await A.send({ method: 'GET', path: '/api/roles' });
    if (!roles.ok) return say(`Could not read the roles: ${roles.error}`);
    await run(`${s.on ? 'Bench' : 'Unbench'} ${s.name}`, s.id, 'bench', [A.bench(s.id, s.role, roles.body.version, !s.on)]);
  },
  async read(s) {
    if (!s.session) return say(`${s.name} has no conversation yet.`);
    const r = SAMPLE ? { ok: true, body: { data: [] } } : await A.send({ method: 'GET', path: `/api/sessions/${encodeURIComponent(s.session)}/messages` });
    if (!r.ok) return say(`Could not read it: ${r.error}`);
    await ask({ title: `${s.name}'s conversation`, text: 'The latest messages, newest at the bottom.', rows: A.transcript(r.body.data) });
  },
};
for (const q of PAD) DO[q.id] = s => talk(`Ask ${s.name}: ${q.label}`, s, q.id, [A.message(s.id, A.QUESTIONS[q.id])]);

async function newTicket() {
  const got = SAMPLE ? { ok: true, body: { data: [] } } : await A.send({ method: 'GET', path: '/api/workspaces' });
  if (!got.ok) return say(`Could not read the workspaces: ${got.error}`);
  const options = [...got.body.data.filter(w => w.exists && w.git).map(w => ({ value: w.name, label: w.name })), { value: '', label: 'No project (a scratch folder)' }];
  const a = await ask({ title: 'New ticket', text: 'It starts at once with the pm, who scopes it and picks a builder.', fields: [
    { id: 'workspace', label: 'Project', type: 'select', options }, { id: 'request', label: 'What do you need', required: true, rows: 7 }], actions: [{ id: 'go', label: 'Start the ticket', tone: 'go' }] });
  if (a) await run('New ticket', 'fleet', 'ticket', [A.newTicket(a.values)]);
}

const dismiss = id => { dismissed.add(id); localStorage.setItem('dismissed', JSON.stringify([...dismissed].slice(-300))); draw(); };
async function handle(id) {
  const n = needs(data).find(x => x.id === id);
  if (!n) return;
  if (n.kind === 'Approval') {
    const a = await ask({ title: 'Allow this?', text: n.text, actions: [{ id: 'yes', label: 'Allow', tone: 'go' }, { id: 'no', label: 'Deny', tone: 'stop' }] });
    if (a) {
      const r = await run(`${a.action === 'yes' ? 'Allow' : 'Deny'}: ${n.text}`, 'fleet', 'need', [A.permit(id, a.action === 'yes')]);
      if (r?.ok) {
        if (Array.isArray(data.permissions)) data.permissions = data.permissions.filter(p => p.id !== id);
        if (view?.d) view.d.permissions = data.permissions;
        draw();
      }
    }
  } else if (n.kind === 'Blocked') {
    const a = await ask({ title: 'Unblock this ticket', text: n.text, fields: [
      { id: 'note', label: 'Note for whoever continues', rows: 4 },
      { id: 'agent', label: 'Continue with', type: 'select', options: [{ value: '', label: 'The same seat' }, ...view.all.filter(o => o.on && o.state !== 'down').map(o => ({ value: o.id, label: labelOf(o.id) }))] }],
      actions: [{ id: 'go', label: 'Continue', tone: 'go' }, { id: 'close', label: 'Accept as done (skips testing)' }, { id: 'cancel', label: 'Cancel the ticket', tone: 'stop' }] });
    if (!a) return;
    const { note, agent } = a.values;
    if (a.action === 'go') return void await run('Continue the ticket', 'fleet', 'need', [A.continueTicket(id, { note, agent })]);
    const sure = await ask({ title: a.action === 'close' ? 'Accept it without a tester?' : 'Cancel this ticket?', text: a.action === 'close' ? 'It closes as your decision. Nothing is merged for you.' : 'It cannot be reopened. Its worktree is removed if it has no unsaved changes.', actions: [{ id: 'yes', label: a.action === 'close' ? 'Accept it' : 'Cancel the ticket', tone: 'stop' }] });
    if (sure) await run(a.action === 'close' ? 'Accept the ticket' : 'Cancel the ticket', 'fleet', 'need', [a.action === 'close' ? A.continueTicket(id, { note, close: true }) : A.cancelTicket(id, note)]);
  } else if (n.kind === 'Inbox' || n.kind === 'Alert') {
    const canAnswer = n.kind === 'Inbox' && !!n.agent;
    const canDone = Boolean(n.sessionId);
    const title = n.kind === 'Alert' ? 'Alert from fleet-api' : (n.sender ? `Message from ${labelOf(n.sender)}` : 'Inbox message');
    const actions = [
      ...(canAnswer ? [{ id: 'answer', label: 'Answer', tone: 'go' }] : []),
      ...(n.aboutAgent ? [{ id: 'select', label: `Select ${labelOf(n.aboutAgent)}` }] : []),
      ...(canDone ? [{ id: 'done', label: 'Done', tone: canAnswer ? undefined : 'go', free: true }] : []),
    ];
    const a = await ask({
      title,
      message: n.body,
      fields: canAnswer ? [{ id: 'text', label: 'Reply', required: true, rows: 4 }] : [],
      actions,
    });
    if (!a) return;
    if (a.action === 'select' && n.aboutAgent) {
      pick(n.aboutAgent);
      if (matchMedia('(max-width: 1060px)').matches) document.querySelector('.inspector').scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' });
    } else if (a.action === 'answer' && canAnswer) {
      const r = await run(`Answer ${n.agent}`, 'fleet', 'need', [A.message(n.agent, a.values.text)]);
      if (r?.ok && n.handshakeId && !SAMPLE) A.send(A.ack(n.handshakeId));
    } else if (a.action === 'done' && canDone) {
      const r = await run(`Done: ${n.sender || 'message'}`, 'fleet', 'need', [A.dismissInbox(n.sessionId, n.id)]);
      if (r?.ok) {
        data.inbox = (data.inbox || []).filter(x => x.id !== n.id);
        if (n.handshakeId) {
          if (!SAMPLE) A.send(A.ack(n.handshakeId));
          dismiss(n.handshakeId);
        } else {
          draw();
        }
      }
    }
  } else {
    const lost = n.kind === 'Undelivered';
    const a = await ask({ title: lost ? `Follow up with ${labelOf(n.agent)}` : `Answer ${labelOf(n.agent)}`, text: lost ? `This never arrived: ${n.text}. fleet-api kept only its subject, so write what it needs to know.` : n.text,
      fields: [{ id: 'text', label: 'Message', required: true, rows: 5, value: `About "${n.text}": ` }], actions: [{ id: 'send', label: 'Send', tone: 'go' }, { id: 'hide', label: 'Hide from this list', free: true }] });
    if (!a) return;
    if (a.action === 'send') {
      const r = await run(`${lost ? 'Follow up with' : 'Answer'} ${n.agent}`, 'fleet', 'need', [A.message(n.agent, a.values.text), ...(lost ? [] : [A.ack(id)])]);
      if (!r?.ok) return;
    }
    dismiss(id);
  }
}

async function openQuotaModal() {
  const d = view?.d || data, now = Date.now();
  const lims = d.limits || [], errs = d.limitsErrors || [];
  const rows = [
    ...lims.map(l => ({
      who: 'assistant',
      label: `${l.provider}${l.group ? ` (${l.group})` : ''} · ${l.window}`,
      text: `${l.balance != null ? `$${Number(l.balance).toFixed(2)} ${l.currency || ''}` : `${l.used_percent}% used`}${l.resets_at ? ` · resets ${until(l.resets_at, now)}` : ''}`,
    })),
    ...errs.map(e => ({ who: 'error', label: `${e.provider} · probe error`, text: e.error })),
  ];
  await ask({ title: 'Provider quotas & service limits', text: 'Live telemetry from GET /limits.', rows });
}

async function openInboxHistory() {
  const now = Date.now();
  const wait = sortNewestFirst(needs(view?.d || data).filter(n => !dismissed.has(n.id) && (n.kind === 'Inbox' || n.kind === 'Alert')));
  const res = await ask({
    title: `Human-supervisor inbox (${wait.length})`,
    text: 'Newest first. Click any item to answer, select its agent, or mark Done.',
    items: wait.map(n => ({
      id: n.id,
      tone: n.kind === 'Alert' ? 'crit' : 'warn',
      who: n.sender || n.kind,
      reason: n.text,
      age: validAt(n.at) ? ago(n.at, now) : '',
    })),
  });
  if (res?.action === 'pick' && res.id) handle(res.id);
}

function pick(id) {
  if (!view.all.some(s => s.id === id)) return;
  selected = id;
  if (!SAMPLE && !agentNow(id)?.seat) enrichLiveDetails(Date.now()).then(() => draw());
  draw();
  if (page === 'topology') {
    const area = $('topo'), node = [...area.querySelectorAll('.t-node[data-agent], .pipe-step[data-agent], .pipe-agent-card[data-agent]')].find(el => el.dataset.agent === id);
    if (node) {
      const frame = area.getBoundingClientRect(), bounds = node.getBoundingClientRect();
      if (bounds.top < frame.top) area.scrollTop -= frame.top - bounds.top;
      else if (bounds.bottom > frame.bottom) area.scrollTop += bounds.bottom - frame.bottom;
      if (bounds.left < frame.left) area.scrollLeft -= frame.left - bounds.left;
      else if (bounds.right > frame.right) area.scrollLeft += bounds.right - frame.right;
    }
  }
}
function show(name) { hideTopoHover(); page = name; history.replaceState(null, '', `#${name}`); draw(); }
const SEAT_ACTIONS = new Set(['stop', 'read']);
const act = id => { const s = agentNow(selected); if (s && DO[id] && (!s.seat || SEAT_ACTIONS.has(id))) DO[id](s); };

/* The right-click wheel: the four things most often wanted, around the pointer. */
const WHEEL = [['status', 185], ['eta', 275], ['stuck', 5], ['clear', 95]];
function openWheel(x, y) {
  const at = (r, deg) => [100 + r * Math.cos(deg * Math.PI / 180), 100 + r * Math.sin(deg * Math.PI / 180)].map(v => v.toFixed(1)).join(' ');
  $('radial').innerHTML = `<svg viewBox="0 0 200 200">${WHEEL.map(([id, a]) => {
    const [tx, ty] = at(65, a + 40).split(' ');
    return `<g class="radial-item" role="button" tabindex="0" data-do="${id}"><path d="M${at(92, a)}A92 92 0 0 1 ${at(92, a + 80)}L${at(38, a + 80)}A38 38 0 0 0 ${at(38, a)}Z"/><text x="${tx}" y="${Number(ty) + 4}">${ACTIONS.find(b => b.id === id).label}</text></g>`;
  }).join('')}<circle class="radial-hub" cx="100" cy="100" r="34"/><text class="radial-name" x="100" y="104">${h(initials(agentNow(selected).name))}</text></svg>`;
  $('radial').style.left = `${Math.max(105, Math.min(innerWidth - 105, x))}px`;
  $('radial').style.top = `${Math.max(105, Math.min(innerHeight - 105, y))}px`;
  $('radial').classList.add('open');
  $('radial').querySelector('.radial-item').focus({ preventScroll: true });
}
const closeWheel = () => $('radial').classList.remove('open');
function openHandoff(key, target, moveId = null) {
  handoffDetail = key;
  handoffMoveId = moveId;
  expandedHandoff = null;
  handoffFocus = target;
  handoffFocusKey = key;
  drawHandoffDetail();
  $('handoff-detail').querySelector('.handoff-close')?.focus({ preventScroll: true });
}
function closeHandoff() {
  if (!handoffDetail) return;
  handoffDetail = null;
  handoffMoveId = null;
  expandedHandoff = null;
  $('handoff-detail').hidden = true;
  const restore = handoffFocus?.isConnected === false && handoffFocusKey
    ? document.querySelector(`[data-handoff="${CSS.escape(handoffFocusKey)}"]`)
    : handoffFocus;
  restore?.focus?.({ preventScroll: true });
  handoffFocus = null;
  handoffFocusKey = null;
}

/* The palette */
let found = [], at = 0;
function search() {
  const q = $('palette-input').value.trim().toLowerCase(), s = agentNow(selected);
  found = [
    { label: 'Open Assistant', hint: selected ? `chat with ${selected}` : '', run: () => (selected ? assistant.openAgent(selected, { fromAction: true, prefillError: true }) : assistant.openPanel()) },
    ...view.all.map(a => ({ label: a.seat ? `${a.name} — ${a.workspace} · ${a.ticket}` : a.name, hint: [a.job, condition(a)?.text].filter(Boolean).join(' · '), run: () => pick(a.id) })),
    ...(s ? ACTIONS.filter(a => !s.seat || SEAT_ACTIONS.has(a.id)).map(a => ({ label: `${a.label} ${s.name}`, hint: a.k, run: () => act(a.id) })) : []),
    { label: 'New ticket', hint: 'T', run: newTicket },
    { label: `${SAMPLE ? 'Turn off' : 'Turn on'} Test mode`, hint: 'Test mode', run: toggleTestMode },
    ...VIEWS.map((v, i) => ({ label: `Go to ${v}`, hint: String(i + 1), run: () => show(v) })),
  ].filter(e => !q || `${e.label} ${e.hint}`.toLowerCase().includes(q)).slice(0, 40);
  at = Math.max(0, Math.min(at, found.length - 1));
  $('palette-list').innerHTML = found.map((e, i) => `<button type="button" class="pal-row" tabindex="-1" data-row="${i}" aria-selected="${i === at}"><span>${h(e.label)}</span>${e.hint ? `<kbd>${h(e.hint)}</kbd>` : ''}</button>`).join('') || '<p class="lane-empty">No match.</p>';
  $('palette-list').querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
function toggleTestMode() {
  const url = new URL(location.href);
  if (SAMPLE) url.searchParams.delete('sample');
  else url.searchParams.set('sample', '');
  location.assign(`${url.pathname}${url.search}${url.hash}`);
}
function openPalette() { $('palette-input').value = ''; at = 0; $('palette').showModal(); search(); }
function choose(i) { const e = found[i]; $('palette').close(); e?.run(); }
$('palette-input').addEventListener('input', () => { at = 0; search(); });
$('palette').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % (found.length || 1); search(); }
  if (e.key === 'Enter') { e.preventDefault(); choose(at); }
});

document.addEventListener('click', e => {
  if (e.target.closest?.('#assistant-panel')) { if (handoffDetail) closeHandoff(); return; }
  const on = sel => e.target.closest(sel);
  const inspectorTabButton = on('[data-inspector-tab]');
  if (inspectorTabButton) {
    const openingSession = inspectorTabButton.dataset.inspectorTab === 'session';
    const draft = inspectorDrafts.get(selected);
    restoreInspectorDraftFocus = Boolean(openingSession && draft?.restoreFocus);
    inspectorTab = openingSession ? 'session' : 'overview';
    localStorage.setItem('fleet-controller-inspector-tab', inspectorTab);
    draw();
    return;
  }
  const stopSessionButton = on('[data-stop-session]');
  if (stopSessionButton) {
    const session = stopSessionButton.dataset.stopSession;
    const agent = stopSessionButton.closest('#inspector') ? agentNow(selected) : null;
    if (session && agent?.session === session && agent.working) DO.stop({ ...agent, session });
    return;
  }
  if (handoffDetail && !on('#handoff-detail') && !on('[data-handoff]')) closeHandoff();
  if (on('.handoff-close')) return closeHandoff();
  const expand = on('[data-handoff-show-all]');
  if (expand) { expandedHandoff = expandedHandoff === expand.dataset.handoffShowAll ? null : expand.dataset.handoffShowAll; return drawHandoffDetail(); }
  const handoff = on('[data-handoff]');
  if (handoff) {
    openHandoff(handoff.dataset.handoff, handoff, handoff.dataset.handoffMove || null);
    const rowAgent = handoff.closest('.act-row')?.dataset.agent;
    if (rowAgent) pick(rowAgent);
    return;
  }
  const doing = on('[data-do]'), openChat = on('[data-open-chat]'), need = on('[data-need]'), row = on('[data-row]'), chip = on('[data-filter]'), tab = on('[data-view]'), agent = on('[data-agent]');
  const topoLens = on('[data-topo-lens]'), topoTicket = on('[data-topo-ticket]'), topoZoomBtn = on('[data-topo-zoom]');
  closeWheel();
  if (e.target === $('palette')) return $('palette').close();
  if (topoPanMoved) { topoPanMoved = false; return; }
  if (openChat) return assistant.openAgent(openChat.dataset.openChat, { fromAction: true, prefillError: true });
  if (doing) return act(doing.dataset.do);
  if (need) return handle(need.dataset.need);
  if (on('#open-inbox-history')) return openInboxHistory();
  if (on('#quota-strip')) return openQuotaModal();
  if (row) return choose(Number(row.dataset.row));
  if (topoLens) {
    topoLayout = ['circles', 'map', 'pipelines', 'constellation'].includes(topoLens.dataset.topoLens) ? topoLens.dataset.topoLens : 'circles';
    localStorage.setItem('fleet-controller-topo-layout-v2', topoLayout);
    hideTopoHover();
    $('topo').scrollTop = $('topo').scrollLeft = 0;
    return draw();
  }
  if (topoTicket) {
    const tid = topoTicket.dataset.topoTicket || null;
    topoFocusTicket = topoFocusTicket === tid ? null : tid;
    hideTopoHover();
    return draw();
  }
  if (topoZoomBtn) {
    const mode = topoZoomBtn.dataset.topoZoom;
    if (mode === 'fit') topoZoom = 'fit';
    else if (mode === '1') topoZoom = 1;
    else {
      const svg = $('topoSvg');
      const cur = topoZoom === 'fit'
        ? (svg && Number(svg.getAttribute('width')) && Number(svg.getAttribute('viewBox')?.split(' ')[2])
          ? Number(svg.getAttribute('width')) / Number(svg.getAttribute('viewBox').split(' ')[2])
          : 1)
        : Number(topoZoom) || 1;
      topoZoom = Math.max(0.55, Math.min(1.8, Math.round((cur + (mode === 'in' ? 0.15 : -0.15)) * 20) / 20));
    }
    hideTopoHover();
    return draw();
  }
  if (chip) {
    const changingAgentFilter = chip.dataset.filter === 'show' && filter.show !== chip.dataset.value;
    filter[chip.dataset.filter] = chip.dataset.value;
    if (changingAgentFilter) $('topo').scrollTop = $('topo').scrollLeft = 0;
    if (chip.dataset.filter === 'show') rememberAgentFilter();
    return draw();
  }
  if (tab) return show(tab.dataset.view);
  if (on('#new-ticket')) return newTicket();
  if (on('#open-assistant')) return assistant.toggleJayAssistant();
  if (on('#open-palette')) return openPalette();
  if (on('#test-mode')) return toggleTestMode();
  if (on('#simulate')) {
    const pool = view.topoEdges?.length ? view.topoEdges : view.links;
    if (pool.length) pulse(pool[Math.floor(Math.random() * pool.length)]);
    return;
  }
  if (!agent) return;
  pick(agent.dataset.agent);
  // On a narrow screen the controls sit below the board, so go to them.
  if (matchMedia('(max-width: 1060px)').matches) document.querySelector('.inspector').scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' });
});
document.addEventListener('submit', async e => {
  const form = e.target.closest?.('[data-inspector-message]');
  if (!form) return;
  e.preventDefault();
  const id = form.dataset.inspectorMessage;
  const input = form.elements.message;
  const text = input.value.trim();
  if (!text || agentNow(id)?.seat) return;
  if (inspectorSending.has(id)) return;
  inspectorSending.add(id);
  inspectorSendErrors.delete(id);
  inspectorDrafts.set(id, { text: input.value, start: input.selectionStart, end: input.selectionEnd, focused: document.activeElement === input });
  draw();
  const result = await assistant.sendToAgent(id, text);
  inspectorSending.delete(id);
  if (result?.ok) {
    inspectorDrafts.delete(id);
    inspectorSendErrors.delete(id);
    inspectorClearDrafts.add(id);
  } else inspectorSendErrors.set(id, result?.error || 'Message could not be sent.');
  draw();
});
document.addEventListener('input', e => {
  const input = e.target.closest?.('[data-inspector-message-input]');
  if (!input) return;
  const previous = inspectorDrafts.get(input.dataset.inspectorMessageInput) || {};
  inspectorDrafts.set(input.dataset.inspectorMessageInput, {
    ...previous, text: input.value, start: input.selectionStart, end: input.selectionEnd,
  });
});
document.addEventListener('focusin', e => {
  const input = e.target.closest?.('[data-inspector-message-input]');
  const tab = e.target.closest?.('[data-inspector-tab]');
  if (!input) {
    if (!tab) {
      const draft = inspectorDrafts.get(selected);
      if (draft?.restoreFocus) inspectorDrafts.set(selected, { ...draft, restoreFocus: false });
    }
    return;
  }
  const previous = inspectorDrafts.get(input.dataset.inspectorMessageInput) || {};
  inspectorDrafts.set(input.dataset.inspectorMessageInput, {
    ...previous, text: input.value, start: input.selectionStart, end: input.selectionEnd, focused: true,
  });
});
document.addEventListener('focusout', e => {
  const input = e.target.closest?.('[data-inspector-message-input]');
  if (!input) return;
  const previous = inspectorDrafts.get(input.dataset.inspectorMessageInput) || {};
  const tabTarget = e.relatedTarget?.closest?.('[data-inspector-tab]');
  inspectorDrafts.set(input.dataset.inspectorMessageInput, {
    ...previous, text: input.value, start: input.selectionStart, end: input.selectionEnd, focused: false,
    restoreFocus: Boolean(tabTarget || previous.restoreFocus),
  });
});
document.addEventListener('pointerdown', e => {
  const input = e.target.closest?.('[data-inspector-message-input]');
  const tab = e.target.closest?.('[data-inspector-tab]');
  if (tab) {
    const activeInput = document.activeElement?.closest?.('[data-inspector-message-input]');
    if (activeInput) {
      const id = activeInput.dataset.inspectorMessageInput;
      const previous = inspectorDrafts.get(id) || {};
      inspectorDrafts.set(id, {
        ...previous, text: activeInput.value, start: activeInput.selectionStart, end: activeInput.selectionEnd,
        focused: false, restoreFocus: true,
      });
    }
    return;
  }
  if (input) return;
  const draft = inspectorDrafts.get(selected);
  if (draft?.restoreFocus) inspectorDrafts.set(selected, { ...draft, restoreFocus: false });
});
document.addEventListener('dblclick', e => {
  if (e.target.closest?.('#assistant-panel')) return;
  const agent = e.target.closest?.('.card[data-agent], .t-node[data-agent]');
  if (!agent) return;
  pick(agent.dataset.agent);
  assistant.openAgent(agent.dataset.agent, { fromAction: true, prefillError: true });
});
document.addEventListener('change', e => {
  const project = e.target.closest('[data-project-filter]');
  if (!project) return;
  filter.project = project.value;
  filter.show = 'project';
  $('topo').scrollTop = $('topo').scrollLeft = 0;
  rememberAgentFilter();
  draw();
});
document.addEventListener('contextmenu', e => {
  const agent = e.target.closest('.card[data-agent], .t-node[data-agent]');
  if (!agent) return;
  e.preventDefault(); down = false; pick(agent.dataset.agent);
  if (!agentNow(agent.dataset.agent)?.seat) openWheel(e.clientX, e.clientY);
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return $('palette').open ? $('palette').close() : document.querySelector('dialog[open]') || openPalette(); }
  if (e.key === 'Escape') {
    if (topoActiveHover) { e.preventDefault(); topoHoverSuppress = true; hideTopoHover(); return; }
    if (handoffDetail) { e.preventDefault(); closeHandoff(); return; }
    closeWheel();
    if (!document.querySelector('dialog[open]') && e.target.closest?.('#assistant-panel') && !e.target.closest?.('textarea, input, select')) {
      assistant.closePanel();
      return;
    }
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || document.querySelector('dialog[open]') || e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'Enter' && e.target.matches?.('.card[data-agent], .t-node[data-agent]') && e.target.dataset?.agent) {
    e.preventDefault();
    const id = e.target.dataset.agent;
    if (id) { pick(id); assistant.openAgent(id, { fromAction: true, prefillError: true }); }
    return;
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"]')) { e.preventDefault(); return e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
  if (e.target.closest?.('#assistant-panel')) return;
  const k = e.key.toUpperCase();
  if (VIEWS[Number(k) - 1]) return show(VIEWS[Number(k) - 1]);
  if (k === 'T') return newTicket();
  if (k === 'J' || k === 'K') {
    const topoDone = page === 'topology' && !['working', 'ateam'].includes(filter.show)
      ? view.all.filter(s => s.seat && !s.working && (filter.show !== 'project' || s.workspace === filter.project)).map(s => s.id)
      : [];
    const ids = [...new Set([...queue(view.d || data, Date.now()).items.map(c => c.agent), ...view.shown.map(s => s.id), ...topoDone])].filter(id => agentNow(id)), i = ids.indexOf(selected);
    return pick(ids[(i + (k === 'J' ? 1 : -1) + ids.length) % ids.length]);
  }
  const a = ACTIONS.find(x => x.k === k);
  if (a) { closeWheel(); act(a.id); }
});
let resizeFrame = 0;
addEventListener('resize', () => {
  if (resizeFrame) cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    if (view) { draw(); assistant.render(); }
  });
});

// Topology hovercard (WCAG 1.4.13 hoverable, persistent, Esc-dismissible) & canvas drag-to-pan.
const topoEl = $('topo'), topoCardEl = $('topo-hovercard');
if (topoEl?.addEventListener) {
  const hoverTargetOf = el => el?.closest?.('.t-node[data-node-id], .t-handoff[data-edge-key]') || null;
  const scheduleHover = (target, delay) => {
    clearTimeout(topoHoverTimer);
    clearTimeout(topoHideTimer);
    topoHoverSuppress = false;
    const nodeId = target.dataset.nodeId;
    const edgeKey = target.dataset.edgeKey;
    const kind = nodeId ? 'node' : 'edge';
    const id = nodeId || edgeKey;
    if (!id) return;
    if (topoActiveHover?.kind === kind && topoActiveHover?.id === id) return;
    topoHoverTimer = setTimeout(() => showTopoHover(kind, id, target), topoActiveHover ? 40 : delay);
  };
  topoEl.addEventListener('pointerover', e => {
    if (topoPanStart) return;
    const target = hoverTargetOf(e.target);
    if (!target || hoverTargetOf(e.relatedTarget) === target) return;
    scheduleHover(target, 160);
  });
  topoEl.addEventListener('pointerout', e => {
    const target = hoverTargetOf(e.target);
    if (!target || hoverTargetOf(e.relatedTarget) === target) return;
    clearTimeout(topoHoverTimer);
    if (e.relatedTarget?.closest?.('#topo-hovercard')) return;
    topoHideTimer = setTimeout(hideTopoHover, 140);
  });
  topoEl.addEventListener('focusin', e => {
    const target = hoverTargetOf(e.target);
    if (!target) return;
    scheduleHover(target, 200);
  });
  topoEl.addEventListener('focusout', e => {
    const target = hoverTargetOf(e.target);
    if (!target) return;
    if (e.relatedTarget?.closest?.('#topo-hovercard')) return;
    clearTimeout(topoHoverTimer);
    topoHideTimer = setTimeout(hideTopoHover, 100);
  });
  topoEl.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest?.('.t-node, .t-handoff, button, a, input, select')) return;
    if (topoEl.scrollWidth <= topoEl.clientWidth + 2 && topoEl.scrollHeight <= topoEl.clientHeight + 2) return;
    topoPanStart = { x: e.clientX, y: e.clientY, left: topoEl.scrollLeft, top: topoEl.scrollTop };
    topoPanMoved = false;
    topoEl.classList.add('panning');
  });
  topoEl.addEventListener('pointermove', e => {
    if (!topoPanStart) return;
    const dx = e.clientX - topoPanStart.x, dy = e.clientY - topoPanStart.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) topoPanMoved = true;
    topoEl.scrollLeft = topoPanStart.left - dx;
    topoEl.scrollTop = topoPanStart.top - dy;
  });
}
if (topoCardEl?.addEventListener) {
  topoCardEl.addEventListener('pointerenter', () => clearTimeout(topoHideTimer));
  topoCardEl.addEventListener('pointerleave', () => { topoHideTimer = setTimeout(hideTopoHover, 120); });
}

// Popover="hint" fallback and aria-expanded sync for #topo-legend (Modern Web Guidance).
try {
  if (typeof document.createElement === 'function') {
    const probe = document.createElement('div');
    if ('popover' in probe) {
      probe.popover = 'hint';
      if (probe.popover !== 'hint') {
        document.addEventListener('beforetoggle', ({ target, newState }) => {
          if (newState === 'open' && target?.id === 'topo-legend') target.popover = 'auto';
        }, true);
      }
    }
    document.addEventListener('toggle', ({ target, newState }) => {
      if (target?.id === 'topo-legend') $('topo-legend-btn')?.setAttribute('aria-expanded', String(newState === 'open'));
    }, true);
  }
} catch { /* progressive enhancement optional */ }

await refresh();
if (!SAMPLE) setInterval(() => { if (!document.hidden) refresh(); }, 5000);
const circleClock = setInterval(() => {
  if (!document.hidden && page === 'topology' && topoLayout === 'circles') updateCircleClocks($('topo'));
}, 1000);
circleClock?.unref?.();
function renderMapTopology() {
  const canvas = $('topo'), scrollTop = canvas.scrollTop, scrollLeft = canvas.scrollLeft;
  const topologyAll = filter.show === 'working' || filter.show === 'ateam'
    ? view.shown
    : [...view.shown, ...view.all.filter(s => s.seat && !s.working && (filter.show !== 'project' || s.workspace === filter.project))];
  put($('topo-agent-filters'), agentFilterControls('topology', view.all, view.links, Date.now(), view.d));
  put($('topo-chips'), chips('topo', [['all', 'All flows'], ['ticket', `<span class="dot" data-color="${COMM_COLORS.ticket}"></span>Tickets`], ['msg', `<span class="dot" data-color="${COMM_COLORS.message}"></span>Messages`]]) + (SAMPLE ? '<button type="button" class="chip primary" id="simulate">Simulate a hand-off</button>' : ''));
  const rawLinks = view.links.filter(l => filter.topo === 'all' || kindOf(l) === filter.topo);
  const box = canvas.getBoundingClientRect();
  const L = circleLayout(topologyAll, view.d.tickets || [], rawLinks, { minWidth: canvas.clientWidth || box.width, minHeight: canvas.clientHeight || box.height });
  const links = rawLinks.map(l => {
    const route = l.ticket ? L.routes.get(String(l.ticket)) : null;
    return { ...l, agentFrom: l.from, agentTo: l.to, from: route?.get(l.from) || L.alias.get(l.from) || l.from, to: route?.get(l.to) || L.alias.get(l.to) || l.to };
  });
  const places = new Map(L.nodes.map(n => [n.id, n]));
  const touches = l => l.agentFrom === selected || l.agentTo === selected || l.from === selected || l.to === selected;
  const near = new Set([selected, ...links.filter(touches).flatMap(l => [l.from, l.to, l.agentFrom, l.agentTo])]);
  const ticketMoves = new Map();
  for (const link of links.filter(l => l.kind === 'ticket')) {
    const row = ticketMoves.get(link.ticket) || [];
    row.push(link);
    ticketMoves.set(link.ticket, row);
  }
  const edges = links.map(l => {
    const a = places.get(l.from), b = places.get(l.to);
    if (!a || !b) return '';
    const back = l.kind === 'ticket' && l.sentBack, kind = kindOf(l);
    const branch = l.kind === 'ticket' ? L.branches.find(row => String(row.ticket.id) === String(l.ticket)) : null;
    const jayBranch = branch && (l.agentFrom === HUMAN || l.from === HUMAN);
    const pathPoints = jayBranch
      ? (() => {
          const route = L.routes.get(String(l.ticket));
          const target = route?.get(l.to) || l.to;
          return L.branchPaths.find(item => String(item.ticket) === String(l.ticket)
            && String(item.target) === String(target))?.points || [];
        })()
      : L.linkPaths.find(item => item.key === l.key)?.points || [];
    const path = pathPoints.length ? `M${pathPoints.map(point => `${point[0]} ${point[1]}`).join('L')}` : '';
    if (!path) return '';
    const sender = l.kind === 'ticket' && l.from === HUMAN ? l.sender : null;
    const ticket = l.ticket ? (view.d.tickets || []).find(t => String(t.id) === String(l.ticket)) : null;
    const endpointName = id => {
      const node = places.get(id);
      return node?.ticketBranchAgent || node?.seat ? `${node.name}${node.job ? ` (${node.job})` : ''}` : labelOf(id);
    };
    const title = `${sender ? `${HUMAN_NAME} (sender: ${sender})` : endpointName(l.from)} to ${endpointName(l.to)}${ticket ? `, ${ticket.workspace || 'Unknown project'}, ${ticket.stage || l.stage || 'unknown stage'}, ${l.ticket}, ${ticket.state}` : ''}: ${l.text}`;
    const newest = l.kind === 'ticket' && ticket?.state === 'open' && ticket.hops?.at(-1)?.state === 'running' && l.at === Math.max(...(ticketMoves.get(l.ticket) || []).map(x => x.at));
    const marker = back ? 'ar-return' : `ar-${kind}`;
    const cls = `t-edge ${kind}${l.kind === 'message' ? ' dash' : ''}${back ? ' return dash' : ''}${newest ? ' newest' : ''}${touches(l) ? ' hot' : ' dim'}`;
    const description = `${back ? 'Sent back' : l.kind === 'ticket' ? 'Ticket' : 'Message'}: ${title}${l.count > 1 ? ` (${l.count} hand-offs)` : ''}`;
    return { hot: touches(l), html: `<g class="t-handoff" role="button" tabindex="0" data-handoff="${h(l.key)}" aria-label="${h(description)}"><path class="t-edge-hit" d="${path}"/><path class="${cls}" data-stroke="${commColor(l)}" d="${path}" marker-end="url(#${marker})" aria-hidden="true"/></g>${l.count > 1 ? `<text class="t-edge-count" x="${(a.x + b.x) / 2}" y="${(a.y + b.y) / 2 - 8}" aria-hidden="true">${l.count}</text>` : ''}` };
   }).filter(Boolean).sort((a, b) => a.hot - b.hot);
  const branchEdges = filter.topo === 'msg' ? [] : L.branches.flatMap(({ ticket, ids }) => {
    const first = places.get(ids[1]), jay = places.get(HUMAN);
    if (!first || !jay || links.some(l => l.kind === 'ticket' && String(l.ticket) === String(ticket.id))) return [];
    const name = `${first.name || labelOf(first.id)}${first.job ? ` (${first.job})` : ''}`;
    const text = `Jay to ${name}: ${ticket.workspace || 'Unknown project'}, ${ticket.stage || 'unknown stage'}, ${ticket.id}, ${ticket.state}`;
     const points = L.branchPaths.find(item => String(item.ticket) === String(ticket.id)
       && String(item.target) === String(ids[1]))?.points || [];
    const path = points.length ? `M${points.map(point => `${point[0]} ${point[1]}`).join('L')}` : '';
    const to = first.agentId || first.id;
    const key = `${HUMAN}>${ids[1]}>ticket>${ticket.id}`;
    view.detailLinks.push({ key, kind: 'ticket', ticket: ticket.id, count: 1, moves: [{ id: `${ticket.id}:first`, kind: 'ticket', from: HUMAN, to, at: Date.parse(ticket.hops?.[0]?.started || '') || 0, ticket: ticket.id, request: String(ticket.request || ''), text: String(ticket.request || '') }] });
    return [`<g class="t-handoff t-branch-handoff" role="button" tabindex="0" data-handoff="${h(key)}" aria-label="${h(`Ticket: ${text}`)}"><path class="t-edge-hit" d="${path}"/><path class="t-branch-edge" data-stroke="${COMM_COLORS.ticket}" d="${path}" marker-end="url(#ar-ticket)" aria-hidden="true"/></g>`];
  });
  const key = Object.entries(STAGE_COLORS).map(([stage, color]) => `<span class="t-key-item"><i data-color="${color}"></i>${stage[0].toUpperCase()}${stage.slice(1)}</span>`).join('');
  const edgeKey = `<div class="t-comm-key" aria-label="Communication line key"><span class="t-comm-item"><i data-line-color="${COMM_COLORS.ticket}"></i>Ticket</span><span class="t-comm-item"><i class="return" data-line-color="${COMM_COLORS.ticket}"></i>Sent back</span><span class="t-comm-item"><i class="message" data-line-color="${COMM_COLORS.message}"></i>Message</span></div>`;
  const edgeDefs = [['ticket', COMM_COLORS.ticket], ['msg', COMM_COLORS.message], ['return', COMM_COLORS.ticket]].map(([id, color]) => `<marker id="ar-${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1.3 8.8 5 0 8.7z" data-fill="${color}"/></marker>`).join('');
  put(canvas, `<div class="t-keys"><div class="t-stage-key" aria-label="Stage colours">${key}</div>${edgeKey}</div><svg viewBox="0 0 ${L.width} ${L.height}" id="topoSvg" width="${L.width}" height="${L.height}" role="group" aria-label="Ticket branches, agents, and hand-offs"><defs>${edgeDefs}</defs>
    <g id="edges">${branchEdges.join('')}${edges.map(e => e.html).join('')}</g>
   ${L.branches.map(({ ticket, top, laneX }) => {
     const fullRequest = String(ticket.request || ticket.id);
     const title = fullRequest.replace(/\s+https?:\/\/\S+/gi, '').replace(/\s+\d{4}-\d{2}-\d{2}\s*$/, '').trim();
     const project = ticket.workspace || 'Unknown project';
     const ticketNo = String(ticket.id || '');
     const full = `${fullRequest} · ${project} · ${ticketNo}`;
     const capacity = Math.max(8, Math.floor((L.width - laneX - 16) / 7));
     const metaBudget = Math.max(8, Math.floor(capacity * 0.45));
     const projectLimit = Math.max(1, Math.floor((metaBudget - ticketNo.length - 6) / 2));
     const shortProject = project.length > projectLimit ? `${project.slice(0, Math.max(0, projectLimit - 1))}…` : project;
     const shortTicket = ticketNo.length > projectLimit ? `${ticketNo.slice(0, Math.max(0, projectLimit - 1))}…` : ticketNo;
     const metaLength = shortProject.length + shortTicket.length + 6;
     const titleLimit = Math.max(1, capacity - metaLength);
     const titlePart = title.length > titleLimit ? `${title.slice(0, Math.max(0, titleLimit - 1))}…` : title;
     return `<text class="t-branch-title" x="${laneX}" y="${top + 17}" text-anchor="start"><title>${h(full)}</title>${h(titlePart)}<tspan class="t-branch-meta">${h(` · ${shortProject}`)}</tspan><tspan class="t-branch-number">${h(` · ${shortTicket}`)}</tspan></text>`;
    }).join('')}
     ${L.activeCount ? `<text class="t-group-title" x="8" y="${L.activeY + 16}">Working · ${L.activeCount}</text>` : ''}
     <text class="t-group-title" x="8" y="${L.idleY + 16}">Idle · ${L.idleCount}</text>
    ${L.nodes.map(n => {
      const human = n.id === HUMAN, onTicket = n.seat || n.ticketBranchAgent, c = human ? null : condition(n), r = n.radius || L.circleR;
      const selectedId = n.agentId || n.id;
       const stageColor = human ? '#eef1f6' : STAGE_COLORS[n.column] || STAGE_COLORS.support;
      const pct = human ? null : used(n), circumference = Math.round(2 * Math.PI * (r + 5) * 10) / 10;
      const state = human ? 'Requests and answers' : n.seat ? (n.ticketBlocked || n.blocked ? 'Blocked' : n.working ? 'Working' : 'Done') : spoken(n);
      const stateLabel = n.ticketBranchAgent && n.ticketBlocked && !state.toLowerCase().includes('blocked') ? `${state} · Blocked` : state;
      const detail = onTicket ? `${n.workspace}, ${n.ticket}, ${n.stage}, ${stateLabel}` : `${n.job || ''}${n.job ? ', ' : ''}${stateLabel}`;
       const fullName = human ? HUMAN_NAME : n.name;
       const labelWidth = human ? Math.min(140, n.x * 2, (L.width - n.x) * 2) : Math.min(L.seatStep, n.x * 2, (L.width - n.x) * 2);
       const nameFont = Math.max(12, Math.min(20, L.width * 0.0105));
       const nameLimit = Math.max(1, Math.floor((L.phone ? labelWidth : Math.max(1, labelWidth - 16)) / (nameFont * 0.62)));
       const shortName = fullName.length > nameLimit ? `${fullName.slice(0, Math.max(0, nameLimit - 1))}…` : fullName;
       const statusFont = Math.max(12, Math.min(16, L.width * 0.009));
       const statusLimit = Math.max(1, Math.floor((L.phone ? labelWidth : Math.max(1, labelWidth - 16)) / (statusFont * 0.62)));
       const shortStateLabel = stateLabel.length > statusLimit ? `${stateLabel.slice(0, Math.max(0, statusLimit - 1))}…` : stateLabel;
      const label = [fullName, n.job, onTicket ? n.workspace : null, onTicket ? n.ticket : null, onTicket ? n.stage : null, stateLabel, pct === null ? null : `${pct}% context`].filter(Boolean).join(', ');
      const tip = onTicket ? `${n.request}: ${detail}` : `${detail}${pct === null ? ', context unknown' : `, ${pct}% context`}`;
      const alert = !human && (c || n.blocked || n.ticketBlocked) ? `<path class="t-alert-mark" d="M${n.x + r - 7} ${n.y - r - 9}l10 18h-20z"/><text class="t-alert-text" x="${n.x + r - 7}" y="${n.y - r + 5}">!</text>` : '';
      const ctxRing = pct === null ? '' : `<circle class="t-context-ring${pct >= 100 ? ' full' : pct >= 80 ? ' warn' : ''}" cx="${n.x}" cy="${n.y}" r="${r + 5}" stroke-dasharray="${(circumference * Math.min(100, pct) / 100).toFixed(1)} ${circumference}"/>`;
      const workingRing = !human && n.working ? `<circle class="t-working-ring" cx="${n.x}" cy="${n.y}" r="${r + 11}"/>` : '';
      const nodeCls = `t-node t-circle${human || near.has(n.id) || c || n.working ? '' : ' dim'}${selectedId === selected ? ' selected' : ''}${n.working ? ' working' : ''}${n.blocked || n.ticketBlocked ? ' blocked' : ''}${n.idle ? ' idle-agent' : ''}${human ? ' human' : ''}`;
       const stageWord = human ? 'Ask' : onTicket
         ? ({ route: 'Plan', plan: 'Plan', build: 'Build', test: 'Test', decide: 'Accept', accept: 'Accept' }[String(n.stage || '').toLowerCase()] || '')
         : '';
       return `<g class="${nodeCls} stage-${h(n.column || 'support')}" ${human ? '' : `role="button" tabindex="0" data-agent="${h(selectedId)}" data-focus="node-${h(selectedId)}"`} aria-label="${h(label || HUMAN_NAME)}"><title>${h(human ? HUMAN_NAME : `${labelOf(selectedId)} — ${tip}`)}</title>
         ${selectedId === selected ? `<circle class="t-selection-ring" cx="${n.x}" cy="${n.y}" r="${r + 8}"/>` : ''}${ctxRing}${workingRing}<circle class="t-avatar-circle" cx="${n.x}" cy="${n.y}" r="${r}"/>
         ${human ? '' : `<circle class="t-focus" cx="${n.x}" cy="${n.y}" r="${r + 13}"/>`}
         <text class="t-initials" x="${n.x}" y="${n.y + 4}">${h(stageWord || initials(fullName))}</text>${alert}
          <text class="t-circle-name" x="${n.x}" y="${n.y + r + 25}" text-anchor="middle"><title>${h(fullName)}</title>${h(shortName)}</text>
          <text class="t-circle-status" x="${n.x}" y="${n.y + r + 42}" text-anchor="middle"><title>${h(stateLabel)}</title>${h(shortStateLabel)}</text>
      </g>`;
    }).join('')}</svg>`);
  canvas.scrollTop = scrollTop;
  canvas.scrollLeft = scrollLeft;
}
