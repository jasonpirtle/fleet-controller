import { SOURCES, connectionText, h, load } from './controller-api.js';
import { HEALTH, HUMAN, SIZE, active, ago, compact, curve, isTrouble, layout, lines, moves, needs, stations } from './controller-map.js';

const $ = id => document.getElementById(id);
const SAMPLE = new URLSearchParams(location.search).has('sample');
const RING = 2 * Math.PI * (SIZE.r + 1);
const trouble = state => (['failed', 'down'].includes(state) ? 'red' : isTrouble(state) ? 'amber' : 'none');
const initials = name => name.split(/[-_. ]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const calm = matchMedia('(prefers-reduced-motion: reduce)');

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

let data = {}, errors = [], selected = null, view = null, seen = null;

/** The quick questions around the pad, then the keys under it. `k` is the shortcut printed on the key. */
const PAD = [
  { id: 'status', label: 'Status?', k: 'S' }, { id: 'eta', label: 'ETA?', k: 'E' },
  { id: 'next', label: "What's next?", k: 'N' }, { id: 'stuck', label: 'Blocked?', k: 'B' },
];
const CORE = [{ id: 'start', label: 'Start', k: 'G' }, { id: 'stop', label: 'Stop', k: 'X' }];
const KEYS = [
  { id: 'message', label: 'Message', k: 'M' }, { id: 'help', label: 'Get help', k: 'H' }, { id: 'context', label: 'Add context', k: 'A' },
  { id: 'model', label: 'Swap model', k: 'W' }, { id: 'clear', label: 'Clear', k: 'C' }, { id: 'bench', label: 'Bench', k: 'O' },
];
const button = (b, cls = '') => `<button type="button" id="do-${b.id}" data-do="${b.id}" class="${cls}" aria-keyshortcuts="${b.k}">${h(b.label)}<kbd>${b.k}</kbd></button>`;

function station(s) {
  const used = Math.min(1, (s.tokens || 0) / (s.limit || 1));
  const word = s.state === 'you' ? '' : s.state === 'idle' && used >= 1 ? 'Context full' : HEALTH[s.state];
  const label = s.state === 'you' ? 'You' : `${s.name}, ${s.role}, ${word}, ${Math.round(used * 100)}% of context used`;
  const clip = `clip-${s.id.replace(/[^\w-]/g, '_')}`;
  return `<g class="station" data-id="${h(s.id)}" data-column="${s.column}" data-role="${h(s.role)}" data-state="${s.state}" data-trouble="${trouble(s.state)}"
    transform="translate(${s.x} ${s.y})" ${s.state === 'you' ? `role="img"` : `role="button" tabindex="0" aria-pressed="${s.id === selected}"`} aria-label="${h(label)}">
    <ellipse class="shadow" cy="9" rx="${SIZE.r + 6}" ry="${SIZE.r + 6}"/>
    <circle class="select" r="${SIZE.r + 15}"/><circle class="sweep" r="${SIZE.r + 9}"/>
    <circle class="body" r="${SIZE.r - 5}"/>
    ${s.state === 'you' ? '' : `<circle class="gauge" r="${SIZE.r + 1}"/><circle class="fill${used >= 0.85 ? ' over' : ''}" r="${SIZE.r + 1}" transform="rotate(-90)" stroke-dasharray="${(used * RING).toFixed(1)} ${RING.toFixed(1)}"/>`}
    <text class="initials" dy="10">${h(s.state === 'you' ? 'You' : initials(s.name))}</text>
    ${picture(s.avatar) ? `<clipPath id="${clip}"><circle r="${SIZE.r - 7}"/></clipPath><image href="${h(s.avatar)}" x="${-SIZE.r}" y="${-SIZE.r}" width="${SIZE.r * 2}" height="${SIZE.r * 2}" clip-path="url(#${clip})" preserveAspectRatio="xMidYMid slice"/>` : ''}
    ${s.state === 'you' ? '' : `<text class="name" y="${SIZE.r + 29}">${h(s.name)}</text><text class="status" y="${SIZE.r + 48}">${h(`${s.role} · ${word}`)}</text>`}
  </g>`;
}

function line(l, places, height, taken) {
  const a = places.get(l.from), b = places.get(l.to);
  if (!a || !b) return '';
  const c = curve(a, b, l.kind, { others: [...places.values()].filter(n => n !== a && n !== b), height, taken });
  const who = `${a.name} to ${b.name}: ${l.text}`;
  return `<g class="line" data-key="${h(l.key)}" data-to="${h(l.to)}" data-kind="${l.kind}" data-column="${a.column}" data-role="${h(a.role)}" tabindex="0" role="button" aria-label="${h(who)}">
    <title>${h(who)}</title><g opacity="${l.strength.toFixed(2)}"><path class="track" d="${c.d}"/><polygon points="0,-8 14,0 0,8" transform="${c.tip}"/></g>
    <path class="comet" pathLength="100" d="${c.d}"/><path class="comet core" pathLength="100" d="${c.d}"/><path class="hit" d="${c.d}"/></g>`;
}

function drawMap(now) {
  const all = stations(data, now), list = moves(data), links = lines(list, now);
  const shown = $('show').value === 'all' ? all : active(all, links, now);
  // Beside the desk, the map is as tall as the desk; stacked on a small screen, as tall as it needs.
  const beside = $('desk').offsetTop === $('board').offsetTop;
  const room = $('desk').offsetHeight - $('board').querySelector('.top').offsetHeight - 4;
  const L = layout(shown, { minHeight: beside ? room * SIZE.width / $('map').clientWidth : 0 }), places = new Map(L.nodes.map(n => [n.id, n]));
  const taken = [];
  view = { all, list, links };
  if (!all.some(s => s.id === selected)) selected = (shown.find(s => isTrouble(s.state)) || shown.find(s => s.state === 'working') || shown[0])?.id ?? null;
  const focus = document.activeElement?.closest?.('.station')?.dataset.id;
  $('map').innerHTML = `<svg viewBox="0 0 ${L.width} ${L.height}" role="group" aria-label="Agents and the work moving between them">
    <defs><pattern id="squares" width="25" height="25" patternUnits="userSpaceOnUse"><path class="grid" d="M25 0H0V25"/></pattern></defs>
    <rect width="${L.width}" height="${L.height}" fill="url(#squares)"/>
    ${L.columns.map((c, i) => `${i % 2 ? '' : `<rect class="lane" x="${c.x - L.width / L.columns.length / 2}" width="${L.width / L.columns.length}" height="${L.height}"/>`}<text class="column" x="${c.x}" y="40">${c.name}</text>`).join('')}
    ${links.map(l => line(l, places, L.height, taken)).join('')}${L.nodes.map(station).join('')}</svg>`;
  if (focus) $('map').querySelector(`.station[data-id="${CSS.escape(focus)}"]`)?.focus();
  const count = state => all.filter(s => s.state === state).length;
  const bad = all.filter(s => isTrouble(s.state)).length;
  $('tally').textContent = `${count('working')} working, ${count('idle')} idle, ${bad} need${bad === 1 ? 's' : ''} attention`;
  // Only a hand-off that arrived since the last look gets a pulse; the first look is history.
  if (seen) for (const m of list) if (!seen.has(m.id)) pulse(`${m.from}>${m.to}>${m.kind}`);
  seen = new Set(list.map(m => m.id));
}

function pulse(key) {
  const el = $('map').querySelector(`.line[data-key="${CSS.escape(key)}"]`);
  if (!el) return;
  el.classList.remove('run'); el.getBoundingClientRect(); el.classList.add('run');
  setTimeout(() => el.classList.remove('run'), 1600);
  if (calm.matches) return;
  setTimeout(() => {
    const to = $('map').querySelector(`.station[data-id="${CSS.escape(el.dataset.to)}"]`);
    to?.classList.add('lit'); setTimeout(() => to?.classList.remove('lit'), 1100);
  }, 1150);
}

function drawDesk(now) {
  const s = view.all.find(x => x.id === selected);
  if (!s) { $('desk').innerHTML = '<h2>No agent selected</h2><p>Pick one on the map to control it.</p>'; return; }
  const held = document.activeElement?.id, keep = $('desk').dataset.agent === s.id ? $('answer')?.textContent : null;
  $('desk').dataset.agent = s.id;
  const last = view.list.find(m => m.to === s.id);
  $('desk').innerHTML = `
    <div class="who"><span class="state" data-trouble="${trouble(s.state)}">${HEALTH[s.state]}</span><h2>${h(s.name)}</h2>
      <p>${h(s.role)} on ${h(s.model.split('/').pop())}</p><p>Last active ${h(ago(s.lastAt, now))}</p></div>
    <div class="dials"><div><span class="num">${Math.round(s.tokens / s.limit * 100)}%</span><small>of context used</small>
      <meter min="0" max="${s.limit}" high="${s.limit * 0.85}" value="${s.tokens}" aria-label="Context used"></meter></div>
      <div><span class="num">${s.today === null ? '–' : compact(s.today)}</span><small>${s.today === null ? 'tokens today not known' : 'new tokens today'}</small></div></div>
    <div class="pad" role="group" aria-label="Controls for ${h(s.name)}">${PAD.map(b => button(b)).join('')}<div class="core-keys">${CORE.map(b => button(b)).join('')}</div></div>
    <div class="keys">${KEYS.map(b => button(b, 'key')).join('')}</div>
    <p id="answer" role="status"></p>`;
  $('answer').textContent = keep || (last ? `Working from: ${last.text}` : 'No hand-offs yet.');
  if (held?.startsWith('do-')) $(held)?.focus();
}

function drawLists(now) {
  const wait = needs(data);
  $('h-needs').textContent = wait.length ? `Needs you (${wait.length})` : 'Needs you';
  $('needs').innerHTML = wait.length ? `<ul>${wait.map(n => `<li><p><b>${n.kind}</b>${n.agent ? ` ${n.kind === 'Undelivered' ? 'to' : 'from'} ${h(n.agent)}` : ''}<br>${h(n.text)}</p><button type="button" class="key" data-need="${h(n.id)}">${n.action}</button></li>`).join('')}</ul>` : '<p>Nothing is waiting for you.</p>';
  const name = id => (id === HUMAN ? 'You' : id);
  $('activity').innerHTML = view.list.length ? `<ul>${view.list.slice(0, 8).map(m => `<li><time datetime="${new Date(m.at).toISOString()}">${h(ago(m.at, now))}</time><span class="route">${h(name(m.from))} → ${h(name(m.to))}</span><p>${h(m.text)}</p></li>`).join('')}</ul>` : '<p class="none">No hand-offs yet.</p>';
}

function draw() {
  const now = Date.now();
  if (!view) { drawMap(now); drawDesk(now); } // the desk's height sets the map's
  drawMap(now); drawDesk(now); drawLists(now);
}

async function refresh() {
  if (SAMPLE) {
    const { sample } = await import('./controller-sample.js');
    if (!data.agents) data = sample();
  } else {
    const health = await load('/api/health'), c = connectionText(health);
    $('connection').dataset.state = c.state; $('connection').textContent = c.text;
    const got = await Promise.all(Object.entries(SOURCES).map(async ([n, path]) => [n, await load(path)]));
    errors = got.filter(([, r]) => r.error).map(([n]) => n);
    // A failed read keeps the last good rows, so a blip does not empty the board.
    for (const [n, r] of got) if (r.data) data[n] = r.data;
    if (c.state === 'online' && errors.length) $('connection').textContent += ` · could not read ${errors.join(', ')}`;
  }
  draw();
}

let timer = null;
function say(text) { $('said').textContent = text; clearTimeout(timer); timer = setTimeout(() => { $('said').textContent = ''; }, 3500); }
function press(el) {
  if (!SAMPLE) return say('The buttons are not connected yet.');
  el.dataset.state = 'busy';
  setTimeout(() => { el.dataset.state = 'done'; setTimeout(() => delete el.dataset.state, 900); }, 700);
  say('Sample only: nothing was sent.');
}
/** Sample mode: replay a hand-off now and then, so the movement can be judged. */
function rehearse() {
  let i = 0;
  setInterval(() => { if (!document.hidden && view?.links.length) pulse(view.links[i++ % view.links.length].key); }, 2600);
}

function choose(target) {
  const s = target.closest('.station[role="button"]'), l = target.closest('.line');
  if (s) { selected = s.dataset.id; draw(); return true; }
  if (l) { const hit = view.links.find(x => x.key === l.dataset.key); if (hit) say(`${hit.kind === 'ticket' ? 'Ticket' : 'Message'}: ${hit.text} (${ago(hit.at, Date.now())})`); pulse(l.dataset.key); return true; }
  return false;
}
$('map').addEventListener('click', e => choose(e.target));
$('map').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && choose(e.target)) e.preventDefault(); });
document.addEventListener('click', e => { const b = e.target.closest('[data-do], [data-need], #pause, #new-ticket'); if (b) press(b); });
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.closest('input, textarea, select, dialog')) return;
  const b = [...PAD, ...CORE, ...KEYS].find(x => x.k === e.key.toUpperCase());
  if (b) $(`do-${b.id}`)?.click();
});
$('show').addEventListener('change', draw);
addEventListener('resize', () => { if (view) draw(); });

if (SAMPLE) { $('sample').hidden = false; $('connection').textContent = 'Sample team'; }
await refresh();
if (SAMPLE) rehearse(); else setInterval(() => { if (!document.hidden) refresh(); }, 5000);
