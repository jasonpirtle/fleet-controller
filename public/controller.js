import { SOURCES, connectionText, h, load } from './controller-api.js';
import * as A from './controller-actions.js';
import { ask } from './controller-dialog.js';
import { COLUMNS, HEALTH, HUMAN, HUMAN_NAME, SIZE, active, ago, compact, curve, layout, lines, moves, needs, stations } from './controller-map.js';

const $ = id => document.getElementById(id);
const SAMPLE = new URLSearchParams(location.search).has('sample');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const VIEWS = ['board', 'topology', 'activity'];
const initials = name => (name.split(/[-_. ]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2) || '?').toUpperCase().padEnd(2, name[1]?.toUpperCase() || '');
const COLORS = { pm: '#7c3aed', be: '#0369a1', pe: '#0369a1', sr: '#4338ca', fe: '#b45309', devops: '#0e7490', pt: '#15803d', qa: '#15803d', po: '#be185d' };
const colorOf = role => COLORS[role] || '#475569';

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
    const img = new Image();
    img.onload = () => { pictures.set(url, true); if (view) draw(); };
    img.src = url;
  }
  return pictures.get(url) || false;
}

/** Per agent: its last reply, and the light on each of its buttons. */
const answers = new Map(), lights = new Map(), did = [];
const dismissed = new Set(JSON.parse(localStorage.getItem('dismissed') || '[]'));
let data = {}, errors = [], selected = null, view = null, seen = null;
let page = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'board';
const filter = { show: 'active', topo: 'all', act: 'all' };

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
  for (const x of el.querySelectorAll('[data-picture]')) x.style.backgroundImage = `url("${encodeURI(x.dataset.picture)}")`;
  el.scrollTop = top;
  if (key) (document.getElementById(key) || el.querySelector(`[data-focus="${CSS.escape(key)}"]`))?.focus({ preventScroll: true });
}

const used = s => Math.round((s.tokens || 0) / (s.limit || 1) * 100);
/** The one thing wrong with an agent, or null. */
function condition(s) {
  if (['failed', 'down'].includes(s.state)) return { text: HEALTH[s.state], tone: 'crit' };
  if (['stuck', 'blocked'].includes(s.state)) return { text: HEALTH[s.state], tone: 'warn' };
  return used(s) >= 100 ? { text: 'Context full', tone: 'crit' } : null;
}
const running = s => (s.working ? 'Working' : s.state === 'benched' ? 'Benched' : 'Idle');
/** An agent's state in words, for screen readers: "Working, Blocked" when it is both. */
const spoken = s => [s.working && 'Working', condition(s)?.text].filter(Boolean).join(', ') || running(s);
/** The stop sign of a blocked agent, 14 by 14. */
const STOP_SIGN = '<path class="stop-sign" d="M4.1 0h5.8L14 4.1v5.8L9.9 14H4.1L0 9.9V4.1z"/><path class="stop-bar" d="M3 5.6h8v2.8H3z"/>';
const pills = s => {
  const c = condition(s);
  const mark = s.blocked ? `<svg class="stop-icon" viewBox="0 0 14 14" aria-hidden="true">${STOP_SIGN}</svg>` : `<span class="dot ${c?.tone}"></span>`;
  return `<span class="pill ${s.working ? 'info' : 'neutral'}">${running(s)}</span>${c ? `<span class="pill ${c.tone}">${mark}${c.text}</span>` : s.state === 'benched' ? '' : '<span class="pill ok">Healthy</span>'}`;
};
const bar = pct => `<div class="bar-track"><div class="bar-fill" data-width="${Math.min(pct * 0.88, 100)}" data-color="${pct >= 100 ? '#ef4444' : pct >= 80 ? '#f59e0b' : '#6366f1'}"></div><div class="bar-cap" title="The limit"></div></div>`;
const face = (s, cls) => (picture(s.avatar) ? `<div class="${cls}" data-picture="${h(s.avatar)}"></div>` : `<div class="${cls}" data-color="${colorOf(s.role)}" aria-hidden="true">${h(initials(s.name))}</div>`);
const nameOf = id => (id === HUMAN ? HUMAN_NAME : id);
const jobFor = id => (id === HUMAN ? null : agentNow(id)?.job ?? null);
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
const modelOf = s => s.model.split('/').pop();
const chips = (name, options) => options.map(([id, label]) => `<button type="button" class="chip${filter[name] === id ? ' active' : ''}" id="${name}-${id}" data-filter="${name}" data-value="${id}" aria-pressed="${filter[name] === id}">${label}</button>`).join('');

/** What needs a person, then agents in trouble that are not already in that list. */
function queue() {
  const wait = needs(data).filter(n => !dismissed.has(n.id));
  const listed = new Set(wait.filter(n => n.kind === 'Blocked').map(n => n.agent));
  const trouble = view.all.filter(s => condition(s) && !listed.has(s.id)).sort((a, b) => (condition(a).tone === 'crit' ? 0 : 1) - (condition(b).tone === 'crit' ? 0 : 1));
  return [
    ...wait.map(n => {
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
    ...trouble.map(s => ({
      agent: s.id,
      at: 0,
      tone: condition(s).tone,
      who: s.name,
      whoJob: s.job,
      subject: null,
      subjectJob: null,
      reason: condition(s).text === 'Context full' ? `${used(s)}% context` : condition(s).text,
    })),
  ];
}

function isoTime(at) {
  if (at === null || at === undefined || at === '' || typeof at === 'boolean') return null;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function drawTriage(now) {
  const list = queue();
  const heading = `Needs ${HUMAN_NAME}`;
  $('triage').setAttribute('aria-label', heading);
  document.title = list.length ? `(${list.length}) Fleet Controller` : 'Fleet Controller';
  put($('triage'), `<h2 class="triage-label">${h(heading)} <span class="count-pill">${list.length}</span></h2>${list.map(c => {
    const iso = c.at ? isoTime(c.at) : null;
    const tip = c.subject ? `${labelOf(c.subject)}: ${c.reason}` : c.reason;
    return `<button type="button" class="triage-chip ${c.tone}${!c.need && c.agent === selected ? ' selected' : ''}" data-focus="chip-${h(c.need || c.agent)}" ${c.need ? `data-need="${h(c.need)}"` : `data-agent="${h(c.agent)}"`} title="${h(tip)}"><span class="dot ${c.tone}"></span><span class="triage-who">${h(c.who)}</span>${c.whoJob ? ` <span class="triage-job">${h(c.whoJob)}</span>` : ''}${c.subject ? `<span class="triage-subject"><span class="triage-agent">${h(c.subject)}</span>${c.subjectJob ? ` <span class="triage-job">${h(c.subjectJob)}</span>` : ''}</span>` : ''}${iso ? `<time class="triage-time" datetime="${h(iso)}">${h(ago(c.at, now))}</time>` : ''}<span class="reason">${h(c.reason)}</span></button>`;
  }).join('') || '<span class="triage-none">Nothing is waiting for you.</span>'}<span class="triage-hint">Step through agents with <kbd>J</kbd> <kbd>K</kbd></span>`);
}

function card(s, near, now) {
  const pct = used(s), last = view.list.find(m => m.to === s.id), out = view.list.find(m => m.from === s.id), c = condition(s);
  return `<article class="card${s.id === selected ? ' selected' : ''}${near.has(s.id) || c || s.working ? '' : ' dim'}${c?.tone === 'crit' ? ' is-crit' : ''}${s.working ? ' is-working' : ''}${s.blocked ? ' is-blocked' : ''}" role="button" tabindex="0" data-agent="${h(s.id)}" data-focus="card-${h(s.id)}" aria-pressed="${s.id === selected}" aria-label="${h([s.name, s.job, spoken(s), `${pct}% of context used`].filter(Boolean).join(', '))}">
    <div class="card-top"><div class="card-id">${face(s, 'avatar')}<div><div class="card-name-row"><span class="card-name" title="${h(s.name)}">${h(s.name)}</span>${s.job ? ` <span class="agent-job" title="${h(s.job)}">${h(s.job)}</span>` : ''}</div><div class="card-role">${h(modelOf(s))}</div></div></div></div>
    <div class="card-badges">${pills(s)}<span class="age">${s.lastAt ? h(ago(s.lastAt, now)) : ''}</span>${s.ticket ? `<span class="pill neutral mono" title="${h(s.ticket)}">${h(s.ticket.slice(0, 16))}${s.ticket.length > 16 ? '…' : ''}</span>` : ''}</div>
    <p class="card-snippet">${h(last ? last.text : 'No hand-offs yet.')}</p>
    <div class="mini-ctx"><div class="mini-ctx-meta${pct >= 100 ? ' crit' : ''}"><span>Context</span><span>${pct}%${pct >= 100 ? ' · over limit' : ''}</span></div>${bar(pct)}</div>
    <div class="card-links"><span title="${last ? h(labelOf(last.from)) : ''}">${last ? `← ${partyInline(last.from)}` : ''}</span><span title="${out ? h(labelOf(out.to)) : ''}">${out ? `→ ${partyInline(out.to)}` : ''}</span></div></article>`;
}

function drawBoard(now) {
  // Agents the selected one is trading work with stay bright; the rest step back.
  const near = new Set([selected, ...view.links.filter(l => l.from === selected || l.to === selected).flatMap(l => [l.from, l.to])]);
  put($('show-chips'), chips('show', [['active', 'Active today'], ['all', 'Everyone']]));
  $('tally').textContent = `${view.all.filter(s => s.working).length} working, ${view.all.filter(s => s.state === 'idle').length} idle`;
  put($('board'), COLUMNS.map(col => {
    const list = view.shown.filter(s => s.column === col.id);
    return `<div class="lane"><h2 class="lane-head"><span>${col.name}</span><span class="lane-count">${list.length}</span></h2>${list.map(s => card(s, near, now)).join('') || '<p class="lane-empty">Nobody active</p>'}</div>`;
  }).join(''));
}

function drawTopology() {
  put($('topo-chips'), chips('topo', [['all', 'All flows'], ['ticket', '<span class="dot info"></span>Tickets'], ['msg', '<span class="dot msg"></span>Messages']]) + (SAMPLE ? '<button type="button" class="chip primary" id="simulate">Simulate a hand-off</button>' : ''));
  const links = view.links.filter(l => filter.topo === 'all' || kindOf(l) === filter.topo);
  const box = $('topo').getBoundingClientRect();
  const L = layout(view.shown, { minHeight: box.width ? box.height / box.width * SIZE.width : 0 }), places = new Map(L.nodes.map(n => [n.id, n]));
  const touches = l => l.from === selected || l.to === selected, near = new Set([selected, ...links.filter(touches).flatMap(l => [l.from, l.to])]), taken = [];
  const edges = links.map(l => {
    const a = places.get(l.from), b = places.get(l.to);
    if (!a || !b) return '';
    const c = curve(a, b, l.kind, { others: L.nodes.filter(n => n !== a && n !== b), height: L.height, taken }), kind = kindOf(l);
    return { hot: touches(l), html: `<path class="t-edge ${kind}${kind === 'msg' ? ' dash' : ''}${touches(l) ? ' hot' : ' dim'}" data-key="${h(l.key)}" d="${c.d}" marker-end="url(#ar-${kind})"><title>${h(`${labelOf(l.from)} to ${labelOf(l.to)}: ${l.text}`)}</title></path>` };
  }).filter(Boolean).sort((a, b) => a.hot - b.hot);
  put($('topo'), `<svg viewBox="0 0 ${L.width} ${L.height}" role="group" aria-label="Agents and the work moving between them"><defs>${[['ticket', '#38bdf8'], ['msg', '#a78bfa']].map(([k, c]) => `<marker id="ar-${k}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1.3 8.8 5 0 8.7z" fill="${c}"/></marker>`).join('')}</defs>
    ${L.columns.map(c => `<text class="t-col" x="${c.x}" y="26">${c.name}</text>`).join('')}<g id="edges">${edges.map(e => e.html).join('')}</g>
    ${L.nodes.map(n => {
      const x = n.x - SIZE.w / 2, y = n.y - SIZE.h / 2, you = n.state === 'you', c = you ? null : condition(n);
      const cls = `t-node${near.has(n.id) || c || n.working ? '' : ' dim'}${n.id === selected ? ' selected' : ''}${c?.tone === 'crit' ? ' crit' : ''}${n.working ? ' working' : ''}${n.blocked ? ' blocked' : ''}`;
      const name = n.name.length > 18 ? `${n.name.slice(0, 17)}…` : n.name;
      const job = !you && n.job ? (n.job.length > 22 ? `${n.job.slice(0, 21)}…` : n.job) : null;
      const box = (kind, gap) => `<rect class="${kind}" x="${x - gap}" y="${y - gap}" width="${SIZE.w + gap * 2}" height="${SIZE.h + gap * 2}" rx="${11 + gap}"/>`;
      // Working with something wrong takes two lines: both words and the percentage do not fit on one.
      const says = you ? ['Requests, answers'] : [...(n.working && c ? ['Working'] : []), `${c?.text || running(n)} · ${used(n)}%`];
      const top = job ? (says.length > 1 ? n.y - 18 : n.y - 14) : (says.length > 1 ? n.y - 13 : n.y - 6);
      const jobY = says.length > 1 ? n.y - 2 : n.y + 3;
      const subY = i => (job ? (says.length > 1 ? n.y + 14 + i * 14 : n.y + 21) : (says.length > 1 ? n.y + 5 + i * 15 : n.y + 15));
      return `<g class="${cls}" ${you ? '' : `role="button" tabindex="0" data-agent="${h(n.id)}" data-focus="node-${h(n.id)}"`} aria-label="${h(you ? n.name : [n.name, n.job, spoken(n)].filter(Boolean).join(', '))}"><title>${h(you ? n.name : `${labelOf(n.id)} — ${spoken(n)}, ${used(n)}%`)}</title>${box('t-box', 0)}${n.id === selected ? box('t-ring', 4.5) : ''}${you ? '' : box('t-focus', 9)}
        ${n.blocked ? `<rect class="t-bar" x="${x + 3}" y="${y + 9}" width="4.5" height="${SIZE.h - 18}" rx="2"/><g transform="translate(${x + 10} ${top - 12})">${STOP_SIGN}</g>`
          : `<circle cx="${x + 16}" cy="${top - 5}" r="4" fill="${you ? '#eef1f6' : c ? (c.tone === 'crit' ? '#ef4444' : '#f59e0b') : n.working ? '#38bdf8' : '#22c55e'}"/>`}
        <text class="t-name" x="${x + 27}" y="${top}">${h(name)}</text>${job ? `<text class="t-job" x="${x + 14}" y="${jobY}">${h(job)}</text>` : ''}${says.map((t, i) => `<text class="t-sub" x="${x + 14}" y="${subY(i)}">${h(t)}</text>`).join('')}</g>`;
    }).join('')}</svg>`);
}

const clock = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
function drawActivity(now) {
  const rows = [
    ...view.list.map(m => ({ at: m.at, kind: kindOf(m), from: m.from, to: m.to, routeText: `${labelOf(m.from)} → ${labelOf(m.to)}`, text: m.text, agent: m.to === HUMAN ? m.from : m.to })),
    ...view.all.filter(condition).map(s => ({ at: s.lastAt || now, kind: 'alert', subject: s.id, routeText: labelOf(s.id), text: condition(s).text === 'Context full' ? `Context is ${used(s)}% of its limit. Clear it before its next task.` : HEALTH[s.state], agent: s.id })),
    ...did.map(d => ({ at: d.at, kind: 'you', isHuman: true, routeText: HUMAN_NAME, text: `${d.what}: ${d.result}`, agent: d.agent, bad: !d.ok })),
  ].filter(r => filter.act === 'all' || r.kind === filter.act).sort((a, b) => b.at - a.at).slice(0, 200);
  put($('act-chips'), chips('act', [['all', 'All'], ['ticket', 'Tickets'], ['msg', 'Messages'], ['alert', 'Alerts'], ['you', `${h(HUMAN_NAME)} did`]]));
  $('act-count').textContent = `${rows.length} ${rows.length === 1 ? 'event' : 'events'}`;
  const word = { ticket: ['info', 'ticket'], msg: ['neutral', 'message'], alert: ['crit', 'alert'], you: ['ok', h(HUMAN_NAME)] };
  put($('activity'), rows.map((r, i) => {
    const iso = isoTime(r.at);
    const time = iso
      ? `<time class="act-time" datetime="${h(iso)}" title="${h(ago(r.at, now))}">${now - r.at > 86400_000 ? h(ago(r.at, now)) : clock(r.at)}</time>`
      : '<span class="act-time"></span>';
    const route = r.isHuman
      ? `<span class="party"><span class="party-name">${h(HUMAN_NAME)}</span></span>`
      : r.subject ? partyHtml(r.subject) : `${partyHtml(r.from)} <span class="route-arrow" aria-hidden="true">→</span> ${partyHtml(r.to)}`;
    return `<div class="act-row" role="button" tabindex="0" data-agent="${h(r.agent || '')}" data-focus="row-${i}">${time}<span><span class="pill ${r.bad ? 'crit' : word[r.kind][0]}">${word[r.kind][1]}</span></span><span class="act-route" title="${h(r.routeText)}">${route}</span><span class="act-msg" title="${h(r.text)}">${h(r.text)}</span></div>`;
  }).join('') || '<p class="act-row">Nothing yet.</p>');
}

function drawInspector(now) {
  const s = agentNow(selected);
  if (!s) { put($('insp-head'), '<h2 class="insp-name">No agent selected</h2><p class="insp-sub">Pick one to control it.</p>'); put($('insp-feed'), ''); put($('dock'), ''); return; }
  const pct = used(s), full = pct >= 100, said = answers.get(s.id), list = view.list.filter(m => m.from === s.id || m.to === s.id).slice(0, 8);
  put($('insp-head'), `<div class="insp-title-row"><div class="insp-identity">${face(s, 'insp-avatar')}<div><div class="insp-title-line"><h2 class="insp-name">${h(s.name)}</h2>${s.job ? ` <span class="agent-job">${h(s.job)}</span>` : ''}</div><div class="insp-sub">${h(modelOf(s))} · ${h(ago(s.lastAt, now))}</div></div></div></div>
    <div class="card-badges">${pills(s)}<span class="pill neutral">${COLUMNS.find(c => c.id === s.column).name}</span></div>
    <div class="kpi-grid"><div class="kpi"><span class="kpi-label">Context used</span><span class="kpi-val${full ? ' crit' : pct >= 80 ? ' warn' : ''}">${pct}%</span>${bar(pct)}<span class="kpi-foot">${full ? `<strong>${pct - 100}% over the limit</strong>` : `of ${compact(s.limit)} tokens`}</span></div>
      <div class="kpi"><span class="kpi-label">New tokens today</span><span class="kpi-val">${s.today === null ? '–' : compact(s.today)}</span><span class="kpi-foot">${s.today === null ? 'not known' : 'from Token Ledger'}</span></div></div>`);
  put($('insp-feed'), `<div class="section-kicker"><span>Recent work</span><button type="button" class="link" id="do-read" data-do="read">Read its conversation</button></div>
    ${said ? `<div class="ev-item reply"><div class="ev-top"><span>${said.waiting ? `${h(HUMAN_NAME)} asked` : 'Latest reply'}</span><span>${clock(said.at)}</span></div><div class="ev-text" id="answer">${h(said.text)}</div></div>` : ''}
    ${list.map(m => `<div class="ev-item"><div class="ev-top"><span>${m.from === s.id ? `→ ${partyInline(m.to)}` : `← ${partyInline(m.from)}`}</span><span>${h(ago(m.at, now))}</span></div><div class="ev-text">${h(m.text)}</div></div>`).join('') || '<p class="sub-note">No hand-offs yet.</p>'}`);
  put($('dock'), ['Quick ask', 'Interact', 'Lifecycle'].map(group => `<div class="action-group"><div class="section-kicker"><span>${group}</span></div><div class="action-grid${group === 'Quick ask' ? ' quad' : ''}">${ACTIONS.filter(a => a.group === group).map(a => `<button type="button" class="act-btn ${a.cls || ''}${a.id === 'clear' && full ? ' recommended' : ''}" id="do-${a.id}" data-do="${a.id}" aria-keyshortcuts="${a.k}" ${lights.has(`${s.id}:${a.id}`) ? `data-state="${lights.get(`${s.id}:${a.id}`)}"` : ''}><span>${a.id === 'bench' && !s.on ? 'Unbench' : a.label}</span><kbd>${a.k}</kbd></button>`).join('')}</div></div>`).join(''));
}

let down = false;
addEventListener('pointerdown', () => { down = true; });
addEventListener('pointerup', () => { setTimeout(() => { down = false; }, 0); });
addEventListener('pointercancel', () => { down = false; });
function draw() {
  // A redraw between mouse down and mouse up would swallow the click.
  if (down) return void setTimeout(draw, 150);
  const now = Date.now(), all = stations(data, now), list = moves(data), links = lines(list, now);
  view = { all, list, links, shown: filter.show === 'all' ? all : active(all, links, now) };
  if (!all.some(s => s.id === selected)) selected = (view.shown.find(condition) || view.shown.find(s => s.state === 'working') || view.shown[0] || all[0])?.id ?? null;
  for (const t of document.querySelectorAll('.tab')) { t.classList.toggle('active', t.dataset.view === page); t.setAttribute('aria-pressed', t.dataset.view === page); }
  for (const v of VIEWS) $(`view-${v}`).classList.toggle('active', v === page);
  drawTriage(now); drawInspector(now);
  if (page === 'board') drawBoard(now); else if (page === 'topology') drawTopology(); else drawActivity(now);
  // Only a hand-off that arrived since the last look gets a pulse; the first look is history.
  if (seen) for (const m of list) if (!seen.has(m.id)) pulse(m);
  seen = new Set(list.map(m => m.id));
}

function pulse(m) {
  if (calm.matches) return;
  if (page === 'topology') {
    const line = $('topo').querySelector(`.t-edge[data-key="${CSS.escape(`${m.from}>${m.to}>${m.kind}`)}"]`);
    if (!line) return;
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('class', 't-pulse'); p.setAttribute('pathLength', '100'); p.setAttribute('d', line.getAttribute('d'));
    line.after(p); setTimeout(() => p.remove(), 1500);
  } else if (page === 'board') {
    const el = $('board').querySelector(`[data-agent="${CSS.escape(m.to)}"]`);
    el?.classList.add('lit'); setTimeout(() => el?.classList.remove('lit'), 1200);
  }
}

let refreshSeq = 0;
async function refresh() {
  const seq = ++refreshSeq;
  if (SAMPLE) {
    const { sample } = await import('./controller-sample.js');
    if (seq !== refreshSeq) return;
    if (!data.agents) data = sample();
    $('connection').textContent = 'Sample data, nothing is sent';
  } else {
    const health = await load('/api/health'), c = connectionText(health);
    const got = await Promise.all(Object.entries(SOURCES).map(async ([n, path]) => [n, await load(path)]));
    if (seq !== refreshSeq) return;
    errors = got.filter(([, r]) => r.error).map(([n]) => n);
    // A failed read keeps the last good rows, so a blip does not empty the board.
    for (const [n, r] of got) if (r.data) {
      data[n] = r.data;
      if (r.session_id) data[`${n}SessionId`] = r.session_id;
      else if (n === 'inbox') delete data.inboxSessionId;
    }
    const part = c.state === 'online' && errors.length;
    $('api-dot').className = `dot ${c.state !== 'online' ? 'crit' : part ? 'warn' : 'ok'}`;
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

const others = s => view.all.filter(o => o.id !== s.id && o.on && o.state !== 'down').map(o => ({ value: o.id, label: `${labelOf(o.id)} (${HEALTH[o.state].toLowerCase()})` }));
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
    if (a) await run(`${a.action === 'yes' ? 'Allow' : 'Deny'}: ${n.text}`, 'fleet', 'need', [A.permit(id, a.action === 'yes')]);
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

function pick(id) { if (view.all.some(s => s.id === id)) { selected = id; draw(); } }
function show(name) { page = name; history.replaceState(null, '', `#${name}`); draw(); }
const act = id => { const s = agentNow(selected); if (s && DO[id]) DO[id](s); };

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

/* The palette */
let found = [], at = 0;
function search() {
  const q = $('palette-input').value.trim().toLowerCase(), s = agentNow(selected);
  found = [
    ...view.all.map(a => ({ label: a.name, hint: [a.job, condition(a)?.text].filter(Boolean).join(' · '), run: () => pick(a.id) })),
    ...(s ? ACTIONS.map(a => ({ label: `${a.id === 'bench' && !s.on ? 'Unbench' : a.label} ${s.name}`, hint: a.k, run: () => act(a.id) })) : []),
    { label: 'New ticket', hint: 'T', run: newTicket },
    ...VIEWS.map((v, i) => ({ label: `Go to ${v}`, hint: String(i + 1), run: () => show(v) })),
  ].filter(e => !q || `${e.label} ${e.hint}`.toLowerCase().includes(q)).slice(0, 40);
  at = Math.max(0, Math.min(at, found.length - 1));
  $('palette-list').innerHTML = found.map((e, i) => `<button type="button" class="pal-row" tabindex="-1" data-row="${i}" aria-selected="${i === at}"><span>${h(e.label)}</span>${e.hint ? `<kbd>${h(e.hint)}</kbd>` : ''}</button>`).join('') || '<p class="lane-empty">No match.</p>';
  $('palette-list').querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
function openPalette() { $('palette-input').value = ''; at = 0; $('palette').showModal(); search(); }
function choose(i) { const e = found[i]; $('palette').close(); e?.run(); }
$('palette-input').addEventListener('input', () => { at = 0; search(); });
$('palette').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % (found.length || 1); search(); }
  if (e.key === 'Enter') { e.preventDefault(); choose(at); }
});

document.addEventListener('click', e => {
  const on = sel => e.target.closest(sel);
  const doing = on('[data-do]'), need = on('[data-need]'), row = on('[data-row]'), chip = on('[data-filter]'), tab = on('[data-view]'), agent = on('[data-agent]');
  closeWheel();
  if (e.target === $('palette')) return $('palette').close();
  if (doing) return act(doing.dataset.do);
  if (need) return handle(need.dataset.need);
  if (row) return choose(Number(row.dataset.row));
  if (chip) { filter[chip.dataset.filter] = chip.dataset.value; return draw(); }
  if (tab) return show(tab.dataset.view);
  if (on('#new-ticket')) return newTicket();
  if (on('#open-palette')) return openPalette();
  if (on('#simulate')) return pulse(view.links[Math.floor(Math.random() * view.links.length)]);
  if (!agent) return;
  pick(agent.dataset.agent);
  // On a narrow screen the controls sit below the board, so go to them.
  if (matchMedia('(max-width: 1060px)').matches) document.querySelector('.inspector').scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' });
});
document.addEventListener('contextmenu', e => {
  const agent = e.target.closest('.card[data-agent], .t-node[data-agent]');
  if (!agent) return;
  e.preventDefault(); down = false; pick(agent.dataset.agent); openWheel(e.clientX, e.clientY);
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return $('palette').open ? $('palette').close() : document.querySelector('dialog[open]') || openPalette(); }
  if (e.key === 'Escape') closeWheel();
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || document.querySelector('dialog[open]') || e.target.closest?.('input, textarea, select')) return;
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"]')) { e.preventDefault(); return e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
  const k = e.key.toUpperCase();
  if (VIEWS[Number(k) - 1]) return show(VIEWS[Number(k) - 1]);
  if (k === 'T') return newTicket();
  if (k === 'J' || k === 'K') {
    const ids = [...new Set([...queue().map(c => c.agent), ...view.shown.map(s => s.id)])].filter(id => agentNow(id)), i = ids.indexOf(selected);
    return pick(ids[(i + (k === 'J' ? 1 : -1) + ids.length) % ids.length]);
  }
  const a = ACTIONS.find(x => x.k === k);
  if (a) { closeWheel(); act(a.id); }
});
addEventListener('resize', () => { if (view) draw(); });

await refresh();
if (!SAMPLE) setInterval(() => { if (!document.hidden) refresh(); }, 5000);
