import { SOURCES, connectionText, h, load } from './controller-api.js';
import * as A from './controller-actions.js';
import { ask } from './controller-dialog.js';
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

/** Per agent: what its panel says, and the light on each of its buttons. */
const answers = new Map(), lights = new Map(), did = [];
const dismissed = new Set(JSON.parse(localStorage.getItem('dismissed') || '[]'));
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
const lit = key => (lights.has(key) ? `data-state="${lights.get(key)}"` : '');
const button = (b, cls = '') => `<button type="button" id="do-${b.id}" data-do="${b.id}" ${lit(`${selected}:${b.id}`)} class="${cls}" aria-keyshortcuts="${b.k}">${h(b.label)}<kbd>${b.k}</kbd></button>`;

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
  const held = document.activeElement?.id;
  const last = view.list.find(m => m.to === s.id);
  $('desk').innerHTML = `
    <div class="who"><span class="state" data-trouble="${trouble(s.state)}">${HEALTH[s.state]}</span><h2>${h(s.name)}</h2>
      <p>${h(s.role)} on ${h(s.model.split('/').pop())}</p><p>Last active ${h(ago(s.lastAt, now))}</p><button type="button" class="plain" id="do-read" data-do="read">Read its conversation</button></div>
    <div class="dials"><div><span class="num">${Math.round(s.tokens / s.limit * 100)}%</span><small>of context used</small>
      <meter min="0" max="${s.limit}" high="${s.limit * 0.85}" value="${s.tokens}" aria-label="Context used"></meter></div>
      <div><span class="num">${s.today === null ? '–' : compact(s.today)}</span><small>${s.today === null ? 'tokens today not known' : 'new tokens today'}</small></div></div>
    <div class="pad" role="group" aria-label="Controls for ${h(s.name)}">${PAD.map(b => button(b)).join('')}<div class="core-keys">${CORE.map(b => button(b)).join('')}</div></div>
    <div class="keys">${KEYS.map(b => button(b.id === 'bench' && !s.on ? { ...b, label: 'Unbench' } : b, 'key')).join('')}</div>
    <p id="answer" role="status"></p>`;
  $('answer').textContent = answers.get(s.id) || (last ? `Working from: ${last.text}` : 'No hand-offs yet.');
  if (held?.startsWith('do-')) $(held)?.focus();
}

function drawLists(now) {
  const wait = needs(data).filter(n => !dismissed.has(n.id));
  $('h-needs').textContent = wait.length ? `Needs you (${wait.length})` : 'Needs you';
  $('needs').innerHTML = wait.length ? `<ul>${wait.map(n => `<li><p><b>${n.kind}</b>${n.agent ? ` ${n.kind === 'Undelivered' ? 'to' : 'from'} ${h(n.agent)}` : ''}<br>${h(n.text)}</p><button type="button" class="key" data-need="${h(n.id)}">${n.action}</button></li>`).join('')}</ul>` : '<p>Nothing is waiting for you.</p>';
  $('done').innerHTML = did.length ? `<ul>${did.slice(0, 6).map(d => `<li><p><b data-ok="${d.ok}">${h(d.what)}</b><br>${h(d.result)}</p></li>`).join('')}</ul>` : '<p>Nothing yet.</p>';
  const name = id => (id === HUMAN ? 'You' : id);
  $('activity').innerHTML = view.list.length ? `<ul>${view.list.slice(0, 8).map(m => `<li><time datetime="${new Date(m.at).toISOString()}">${h(ago(m.at, now))}</time><span class="route">${h(name(m.from))} → ${h(name(m.to))}</span><p>${h(m.text)}</p></li>`).join('')}</ul>` : '<p class="none">No hand-offs yet.</p>';
}

let down = false;
addEventListener('pointerdown', () => { down = true; });
addEventListener('pointerup', () => { setTimeout(() => { down = false; }, 0); });
addEventListener('pointercancel', () => { down = false; });
function draw() {
  if (down) return void setTimeout(draw, 150);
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
const agentNow = id => view.all.find(s => s.id === id);
const answer = (agent, text) => { answers.set(agent, text); if (agent === selected && $('answer')) $('answer').textContent = text; };
function light(key, state) {
  if (state) lights.set(key, state); else lights.delete(key);
  const [agent, id] = [key.slice(0, key.lastIndexOf(':')), key.slice(key.lastIndexOf(':') + 1)];
  if (agent === selected && $(`do-${id}`)) { if (state) $(`do-${id}`).dataset.state = state; else delete $(`do-${id}`).dataset.state; }
}

/** Send requests in order, stopping at the first failure. Lights the button and writes down the result. */
async function run(what, agent, id, requests) {
  const key = `${agent}:${id}`;
  if (lights.get(key) === 'busy') return null;
  light(key, 'busy');
  let r = { ok: true, body: {} };
  for (const q of requests) { r = SAMPLE ? { ok: true, body: {}, sample: true } : await A.send(q); if (!r.ok) break; }
  const result = r.sample ? 'Sample only: nothing was sent.' : r.ok ? 'Done' : r.error;
  did.unshift({ what, ok: r.ok, result });
  light(key, r.ok ? 'done' : 'error');
  setTimeout(() => light(key, null), r.ok ? 1500 : 5000);
  say(r.ok ? (r.sample ? result : `${what}: done`) : `${what}: ${result}`);
  drawLists(Date.now());
  if (!SAMPLE) refresh();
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
  answer(s.id, r.sample ? 'Sample only: nothing was sent.' : !r.ok ? r.error : launch ? 'Sent. Waiting for its reply…' : 'Sent.');
  if (launch) reply(s.id, launch);
}

const others = s => view.all.filter(o => o.id !== s.id && o.on && o.state !== 'down').map(o => ({ value: o.id, label: `${o.name} (${o.role}, ${HEALTH[o.state].toLowerCase()})` }));
const DO = {
  async start(s) { await talk(`Start ${s.name}`, s, 'start', [A.ensure(s.id), A.message(s.id, A.RESUME)]); },
  async stop(s) {
    if (!s.session || !['working', 'stuck'].includes(s.state)) return say(`${s.name} is not working on anything right now.`);
    const a = await ask({ title: `Stop ${s.name}?`, text: 'This ends the turn it is on. Unsaved work in that turn may be lost, and a ticket waiting on it will be blocked.', actions: [{ id: 'stop', label: 'Stop it now', tone: 'stop' }] });
    if (a) await run(`Stop ${s.name}`, s.id, 'stop', [A.stop(s.session)]);
  },
  async message(s) {
    const live = s.lane === 'opencode' && s.state === 'working';
    const a = await ask({ title: `Message ${s.name}`, fields: [{ id: 'text', label: 'Message', required: true, rows: 5 }],
      actions: [{ id: 'queue', label: s.state === 'working' ? 'Send after this turn' : 'Send', tone: 'go' }, ...(live ? [{ id: 'now', label: 'Send into this turn' }] : [])] });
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
    const a = await ask({ title: `Clear ${s.name}'s context?`, text: `Its next message starts a fresh session${s.state === 'working' ? ', once this turn ends' : ''}. The old conversation is kept, but it will not remember it.`, actions: [{ id: 'clear', label: 'Clear it', tone: 'stop' }] });
    if (!a) return;
    const r = await run(`Clear ${s.name}`, s.id, 'clear', [A.clear(s.id)]);
    if (r?.ok && !r.sample) answer(s.id, r.body.cleared ? 'Cleared. Its next message starts fresh.' : r.body.pending ? 'It is busy. It will be cleared when this turn ends.' : `Not cleared: ${r.body.reason || 'already fresh'}.`);
  },
  async bench(s) {
    const a = await ask({ title: `${s.on ? 'Bench' : 'Unbench'} ${s.name}?`, text: s.on ? `It stops being picked for ${s.role} work until you bring it back. A turn already running is not stopped.` : `It can be picked for ${s.role} work again.`, actions: [{ id: 'go', label: s.on ? 'Bench it' : 'Bring it back', tone: s.on ? 'stop' : 'go' }] });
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

const dismiss = id => { dismissed.add(id); localStorage.setItem('dismissed', JSON.stringify([...dismissed].slice(-300))); drawLists(Date.now()); };
async function handle(id) {
  const n = needs(data).find(x => x.id === id);
  if (!n) return;
  if (n.kind === 'Approval') {
    const a = await ask({ title: 'Allow this?', text: n.text, actions: [{ id: 'yes', label: 'Allow', tone: 'go' }, { id: 'no', label: 'Deny', tone: 'stop' }] });
    if (a) await run(`${a.action === 'yes' ? 'Allow' : 'Deny'}: ${n.text}`, 'fleet', 'need', [A.permit(id, a.action === 'yes')]);
  } else if (n.kind === 'Blocked') {
    const a = await ask({ title: 'Unblock this ticket', text: n.text, fields: [
      { id: 'note', label: 'Note for whoever continues', rows: 4 },
      { id: 'agent', label: 'Continue with', type: 'select', options: [{ value: '', label: 'The same seat' }, ...view.all.filter(o => o.on && o.state !== 'down').map(o => ({ value: o.id, label: `${o.name} (${o.role})` }))] }],
      actions: [{ id: 'go', label: 'Continue', tone: 'go' }, { id: 'close', label: 'Accept as done (skips testing)' }, { id: 'cancel', label: 'Cancel the ticket', tone: 'stop' }] });
    if (!a) return;
    const { note, agent } = a.values;
    if (a.action === 'go') return void await run('Continue the ticket', 'fleet', 'need', [A.continueTicket(id, { note, agent })]);
    const sure = await ask({ title: a.action === 'close' ? 'Accept it without a tester?' : 'Cancel this ticket?', text: a.action === 'close' ? 'It closes as your decision. Nothing is merged for you.' : 'It cannot be reopened. Its worktree is removed if it has no unsaved changes.', actions: [{ id: 'yes', label: a.action === 'close' ? 'Accept it' : 'Cancel the ticket', tone: 'stop' }] });
    if (sure) await run(a.action === 'close' ? 'Accept the ticket' : 'Cancel the ticket', 'fleet', 'need', [a.action === 'close' ? A.continueTicket(id, { note, close: true }) : A.cancelTicket(id, note)]);
  } else {
    const lost = n.kind === 'Undelivered';
    const a = await ask({ title: lost ? `Follow up with ${n.agent}` : `Answer ${n.agent}`, text: lost ? `This never arrived: ${n.text}. fleet-api kept only its subject, so write what it needs to know.` : n.text,
      fields: [{ id: 'text', label: 'Message', required: true, rows: 5, value: `About "${n.text}": ` }], actions: [{ id: 'send', label: 'Send', tone: 'go' }, { id: 'hide', label: 'Hide from this list', free: true }] });
    if (!a) return;
    if (a.action === 'send') {
      const r = await run(`${lost ? 'Follow up with' : 'Answer'} ${n.agent}`, 'fleet', 'need', [A.message(n.agent, a.values.text), ...(lost ? [] : [A.ack(id)])]);
      if (!r?.ok) return;
    }
    dismiss(id);
  }
}

function press(el) {
  if (el.id === 'new-ticket') return newTicket();
  if (el.dataset.need) return handle(el.dataset.need);
  const s = agentNow(selected);
  if (s && DO[el.dataset.do]) return DO[el.dataset.do](s);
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
document.addEventListener('click', e => { const b = e.target.closest('[data-do], [data-need], #new-ticket'); if (b) press(b); });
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
