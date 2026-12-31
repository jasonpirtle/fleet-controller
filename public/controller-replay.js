// Replays one ticket from the work log: who had it, for how long, and how each step ended.
// The top half is pure functions (events in, a timeline out); the bottom half draws and plays it.
import { SOURCES, h, load } from './controller-api.js';
import { HUMAN_NAME } from './controller-map.js';

export const JAY = 'jay';
const OPEN = new Set(['open', 'running']);
const BAD = /^(BLOCKED|FAIL|REJECT)/i, GOOD = /^(PASS|ACCEPT)/i;
const STAGE = { route: 'Plan', build: 'Build', test: 'Test', decide: 'Accept' };
export const stageOf = step => STAGE[step] || String(step || '').replace(/^./, c => c.toUpperCase());

/** Work-log events of one ticket -> its steps in order, plus what happened to the ticket itself. */
export function readLog(events) {
  const rows = events.map(e => ({ ...e, ms: Date.parse(e.at) })).filter(e => Number.isFinite(e.ms)).sort((a, b) => a.ms - b.ms || a.seq - b.seq);
  const steps = new Map(), marks = [];
  for (const e of rows) {
    if (e.level === 'ticket') { marks.push({ at: e.ms, status: e.status, why: e.explanation || e.reason || '' }); continue; }
    if (e.level !== 'step' || !e.agent) continue;
    const s = steps.get(e.item_id) || { id: e.item_id, n: e.step_no, step: e.step, agent: e.agent, model: '', start: e.ms, end: null, status: 'open', outcome: '', why: '', sha: '' };
    s.model = e.model || s.model;
    s.sha = e.sha || s.sha;
    if (!OPEN.has(e.status)) { s.end = e.ms; s.status = e.status; s.outcome = e.gate_result || e.outcome || ''; s.why = e.explanation || e.reason || ''; }
    steps.set(e.item_id, s);
  }
  return { steps: [...steps.values()].sort((a, b) => a.start - b.start || a.n - b.n), marks };
}

/** pass, fail, done or working. */
export function resultOf(s) {
  if (s.end === null) return 'working';
  if (s.status === 'failed' || BAD.test(s.outcome)) return 'fail';
  return GOOD.test(s.outcome) ? 'pass' : 'done';
}

const workTime = real => Math.min(3.4, 0.8 + Math.log10(1 + real / 1000) * 0.78);
const waitTime = real => Math.min(1.5, 0.5 + Math.log10(1 + real / 1000) * 0.25);

/**
 * Steps -> segments on a play clock, in seconds. Real time is squeezed on a log scale, so a 22 minute build
 * takes about 3 seconds and a 16 second one is still visible. Each segment keeps its real start and end.
 */
export function timeline({ steps, marks }, now = Date.now()) {
  const segs = [];
  let t = 0, prev = JAY, at = marks[0]?.at ?? steps[0]?.start ?? now;
  const add = (seg, length) => { segs.push({ ...seg, t0: t, t1: t + length }); t += length; };
  const seen = new Set([JAY]), place = a => [...seen].indexOf(a);
  for (const s of steps) {
    const gap = s.start - at;
    if (gap > 5000) add({ kind: 'wait', agent: prev, from: at, to: s.start }, waitTime(gap));
    const sent = marks.findLast(m => m.status === 'reassigned' && Math.abs(m.at - s.start) < 5000);
    add({ kind: prev === s.agent ? 'again' : 'move', a: prev, b: s.agent, back: seen.has(s.agent) && place(s.agent) < place(prev), note: (sent?.why || '').replace(/^from \S+ to \S+:\s*/, '').replace(/[*`]/g, ''), from: s.start, to: s.start, step: s }, prev === s.agent ? 0.5 : 0.9);
    seen.add(s.agent);
    const end = s.end ?? Math.max(now, s.start);
    add({ kind: 'work', agent: s.agent, step: s, from: s.start, to: end }, workTime(end - s.start));
    prev = s.agent; at = end;
  }
  const stages = { [JAY]: 'Ask' };
  for (const s of steps) stages[s.agent] ||= stageOf(s.step);
  return { segs, length: t, agents: [...seen], stages, ending: endingOf(marks, steps) };
}

export function endingOf(marks, steps) {
  const last = marks.at(-1)?.status;
  if (steps.at(-1)?.end === null) return { text: 'Still running', cls: 'working' };
  const known = { merged: ['Merged', 'pass'], accepted: ['Accepted', 'pass'], blocked: ['Blocked', 'fail'], cancelled: ['Cancelled', 'fail'], failed: ['Failed', 'fail'] };
  const [text, cls] = known[last] || ['Still open', 'working'];
  return { text, cls };
}

/** What the map shows at play time t. */
export function frame(line, t) {
  const i = line.segs.findIndex(s => t < s.t1), over = i < 0;
  const index = over ? line.segs.length - 1 : i, seg = line.segs[index];
  const nodes = Object.fromEntries(line.agents.map(a => [a, { state: a === JAY ? 'done' : 'idle', turns: 0 }]));
  const used = new Set();
  line.segs.forEach((s, k) => {
    if (k > index || (k === index && !over)) return;
    if (s.kind === 'move') used.add(`${s.a}>${s.b}`);
    if (s.kind === 'work') nodes[s.agent] = { state: resultOf(s.step), turns: nodes[s.agent].turns + 1 };
  });
  const p = !seg ? 0 : over ? 1 : Math.max(0, Math.min(1, (t - seg.t0) / (seg.t1 - seg.t0 || 1)));
  if (seg && !over && seg.kind === 'work') nodes[seg.agent] = { state: 'working', turns: nodes[seg.agent].turns + 1 };
  return { seg, index, p, over, nodes, used, real: seg ? seg.from + (seg.to - seg.from) * p : 0 };
}

export function span(real) {
  const s = Math.max(0, Math.round(real / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
export const titleOf = ticket => String(ticket.request || ticket.id).split('\n')[0].replace(/:?\s*https?:\/\/\S+/g, '').trim() || ticket.id;

// ── Drawing ─────────────────────────────────────────────────────────────────

const at = (n, min, sec = 0) => new Date(Date.UTC(2026, 0, 5, 15, min, sec)).toISOString();
const row = (n, seq, step, agent, status, when, extra = {}) => ({ item_id: `tkt_sample/s${n}`, seq, level: 'step', step_no: n, step, agent, model: 'sample/model', status, at: when, ...extra });
const mark = (seq, status, when, explanation = '') => ({ item_id: 'tkt_sample', seq, level: 'ticket', status, at: when, explanation });
const SAMPLE = [
  mark(1, 'open', at(0, 0)),
  row(1, 1, 'route', 'pm', 'open', at(0, 0, 1)), row(1, 2, 'route', 'pm', 'done', at(0, 0, 18), { outcome: 'FE' }),
  row(2, 1, 'build', 'fe', 'open', at(0, 0, 19)), row(2, 2, 'build', 'fe', 'done', at(0, 17)),
  row(3, 1, 'test', 'pt', 'running', at(0, 17, 1)), row(3, 2, 'test', 'pt', 'failed', at(0, 19), { outcome: 'FAIL', explanation: 'Text overlaps on a phone.' }),
  mark(2, 'reassigned', at(0, 21), 'from pt to fe: Text overlaps on a phone.'),
  row(4, 1, 'build', 'fe', 'open', at(0, 21)), row(4, 2, 'build', 'fe', 'done', at(0, 27)),
  row(5, 1, 'test', 'pt', 'running', at(0, 27, 1)), row(5, 2, 'test', 'pt', 'done', at(0, 29), { outcome: 'PASS' }),
  row(6, 1, 'decide', 'po', 'open', at(0, 29, 1)), row(6, 2, 'decide', 'po', 'done', at(0, 29, 40), { outcome: 'ACCEPT' }),
  mark(3, 'merged', at(0, 30)),
];
const SPEEDS = [0.5, 1, 2, 4];
const name = agent => (agent === JAY ? HUMAN_NAME : agent);
const clock = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const day = ms => new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
const R = 42, RING = 2 * Math.PI * (R + 7);

export function createReplay({ root, app, sample = false }) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const $ = s => root.querySelector(s);
  let tickets = [], ticket = null, log = null, line = null, places = {}, t = 0, playing = false, speed = 1, before = 0, timer = null, back = null, shownStep = -2, asked = 0, note = '';

  root.innerHTML = `
    <header class="rp-top"><span class="rp-banner">Replay</span><span class="rp-past">Showing the past</span><button type="button" class="chip primary" id="rp-close">Back to live</button></header>
    <div class="rp-body"><nav class="rp-tickets" aria-label="Pick a ticket"><h2>Pick a ticket</h2><div id="rp-tickets"></div></nav><div class="rp-main">
    <div class="rp-pick"><h2 id="rp-title"></h2><span class="rp-ending" id="rp-ending"></span></div>
    <div class="rp-stage" id="rp-stage"></div>
    <p class="rp-now" id="rp-now"></p><pre class="rp-note" id="rp-note" hidden></pre>
    <div class="rp-bar"><svg id="rp-track" viewBox="0 0 1000 8" preserveAspectRatio="none" aria-hidden="true"></svg><input type="range" id="rp-seek" min="0" max="1000" value="0" aria-label="Replay position"></div>
    <div class="rp-controls"><button type="button" class="chip primary" id="rp-play">Play</button><button type="button" class="chip" id="rp-problem">Next problem</button><span class="rp-speeds" role="group" aria-label="Speed">${SPEEDS.map(x => `<button type="button" class="chip" data-speed="${x}" aria-pressed="${x === 1}">${x}×</button>`).join('')}</span><time class="rp-clock" id="rp-clock"></time></div>
    <details class="rp-list"><summary id="rp-count">Steps</summary><ol class="rp-steps" id="rp-steps"></ol></details></div></div>`;

  /** Agents in a row (a column on a narrow screen). Sent-back arcs run on the side away from the names. */
  function drawStage() {
    const stage = $('#rp-stage');
    if (!line?.segs.length) { stage.innerHTML = '<p class="rp-empty">The work log has no steps for this ticket.</p>'; return; }
    const tall = stage.clientWidth < 620, n = line.agents.length;
    const W = Math.max(280, stage.clientWidth), H = tall ? n * 130 + 20 : 330;
    places = Object.fromEntries(line.agents.map((a, i) => [a, tall ? { x: 110, y: 68 + i * 130 } : { x: (W / n) * (i + 0.5), y: 200 }]));
    const path = (a, b) => {
      const A = places[a], B = places[b], jump = line.agents.indexOf(b) - line.agents.indexOf(a), gap = R + 12;
      if (jump === 1) return tall ? `M${A.x} ${A.y + gap}L${B.x} ${B.y - gap - 5}` : `M${A.x + gap} ${A.y}L${B.x - gap - 5} ${B.y}`;
      const bow = Math.min(tall ? 78 : 130, 62 + Math.abs(jump) * 22);
      return tall ? `M${A.x - gap} ${A.y}C${A.x - bow - 10} ${A.y} ${B.x - bow - 10} ${B.y} ${B.x - gap - 5} ${B.y}` : `M${A.x} ${A.y - gap}C${A.x} ${A.y - gap - bow} ${B.x} ${B.y - gap - bow} ${B.x} ${B.y - gap - 5}`;
    };
    const edges = new Map(line.segs.filter(s => s.kind === 'move').map(s => [`${s.a}>${s.b}`, s]));
    stage.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h(`Agents on this ticket: ${line.agents.map(name).join(', ')}`)}">
      <defs>${['on', 'off'].map(k => `<marker id="rp-ar-${k}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path class="rp-ar-${k}" d="M0 1.3 8.8 5 0 8.7z"/></marker>`).join('')}</defs>
      ${[...edges].map(([key, s]) => `<path class="rp-edge${s.back ? ' back' : ''}" data-edge="${h(key)}" d="${path(s.a, s.b)}" marker-end="url(#rp-ar-off)"/>`).join('')}
      ${line.agents.map(a => {
        const { x, y } = places[a], tx = tall ? x + R + 24 : x, anchor = tall ? 'start' : 'middle';
        return `<g class="rp-node" data-node="${h(a)}"><circle class="rp-glow" cx="${x}" cy="${y}" r="${R + 15}"/><circle class="rp-circle" cx="${x}" cy="${y}" r="${R}"/><circle class="rp-ring" cx="${x}" cy="${y}" r="${R + 7}" transform="rotate(-90 ${x} ${y})" stroke-dasharray="${RING}" stroke-dashoffset="${RING}"/><text class="rp-initials" x="${x}" y="${y + 6}">${h(line.stages[a])}</text>
          <text class="rp-name" x="${tx}" y="${tall ? y - 4 : y + R + 34}" text-anchor="${anchor}">${h(name(a))}</text><text class="rp-state" x="${tx}" y="${tall ? y + 15 : y + R + 53}" text-anchor="${anchor}"></text></g>`;
      }).join('')}
      <g class="rp-dot" id="rp-dot"><circle class="rp-dot-halo" r="15"/><circle class="rp-dot-core" r="7"/></g></svg>`;
  }

  function drawSteps() {
    $('#rp-ending').textContent = line.ending.text;
    $('#rp-ending').className = `rp-ending ${line.ending.cls}`;
    $('#rp-track').innerHTML = line.segs.map(s => `<rect class="rp-seg ${s.kind === 'work' ? resultOf(s.step) : s.kind}" x="${(s.t0 / line.length) * 1000}" width="${Math.max(1, ((s.t1 - s.t0) / line.length) * 1000 - 2)}" height="8"/>`).join('');
    $('#rp-count').textContent = `Steps (${line.segs.filter(x => x.kind === 'work').length})`;
    $('#rp-steps').innerHTML = line.segs.filter(s => s.kind === 'work').map((s, i) => `<li><button type="button" data-jump="${s.t0}" data-step="${i}"><time>${h(clock(s.from))}</time><b>${h(s.agent)}</b><span>${h(stageOf(s.step.step))}</span><span>${h(span(s.to - s.from))}</span><span class="rp-out ${resultOf(s.step)}">${h(resultOf(s.step) === 'working' ? 'working' : s.step.outcome || s.step.status)}</span></button></li>`).join('');
  }

  /** One short line. The full note is one click away. */
  const short = text => { const first = String(text).split('\n')[0].trim(); return first.length > 110 ? `${first.slice(0, 109)}…` : first; };
  function say(f) {
    const s = f.seg;
    if (f.over) return [`<b>${h(line.ending.text)}</b> in ${h(span(s.to - line.segs[0].from))}`, ''];
    if (s.kind === 'wait') return [`<b>Waiting</b> ${h(span(s.to - s.from))}`, ''];
    if (s.kind === 'work') {
      const bad = resultOf(s.step) === 'fail' && f.p > 0.6;
      return [`<b>${h(stageOf(s.step.step))}</b> ${h(s.agent)}${bad ? ` · <span class="rp-out fail">${h(s.step.outcome || 'Failed')}</span>` : ''}`, bad ? s.step.why : ''];
    }
    const stage = h(stageOf(s.step.step));
    return [s.kind === 'again' ? `<b>${stage}</b> again` : `${s.back ? '<b>Sent back</b> to' : 'To'} <b>${stage}</b>`, s.note];
  }

  function paint() {
    if (!line?.segs.length) return;
    const f = frame(line, t);
    for (const g of root.querySelectorAll('.rp-node')) {
      const a = g.dataset.node, node = f.nodes[a], live = f.seg.kind === 'work' && f.seg.agent === a && !f.over;
      const lit = live ? 'working' : node.state;
      g.setAttribute('class', `rp-node ${lit}${live ? ' live' : ''}`);
      g.querySelector('.rp-ring').setAttribute('stroke-dashoffset', live ? RING * (1 - f.p) : RING);
      const word = { idle: 'Not yet', done: 'Done', pass: 'Passed', fail: 'Problem', working: 'Working' }[node.state];
      g.querySelector('.rp-state').textContent = a === JAY ? 'Asked' : live ? span((f.seg.to - f.seg.from) * f.p) : node.turns > 1 ? `${word} · ${node.turns} turns` : word;
    }
    for (const e of root.querySelectorAll('.rp-edge')) {
      const active = f.seg.kind === 'move' && !f.over && e.dataset.edge === `${f.seg.a}>${f.seg.b}`, on = active || f.used.has(e.dataset.edge);
      e.classList.toggle('on', on); e.classList.toggle('active', active);
      e.setAttribute('marker-end', `url(#rp-ar-${on ? 'on' : 'off'})`);
    }
    const dot = $('#rp-dot'), moving = f.seg.kind === 'move' && !f.over && !calm.matches;
    dot.classList.toggle('show', moving);
    if (moving) {
      const e = root.querySelector(`.rp-edge[data-edge="${CSS.escape(`${f.seg.a}>${f.seg.b}`)}"]`);
      const ease = f.p < 0.5 ? 2 * f.p * f.p : 1 - (2 - 2 * f.p) ** 2 / 2, p = e.getPointAtLength(e.getTotalLength() * ease);
      dot.setAttribute('transform', `translate(${p.x} ${p.y})`);
    }
    const [text, why] = say(f), key = text + why;
    if ($('#rp-now').dataset.key !== key) {
      $('#rp-now').dataset.key = key;
      $('#rp-now').innerHTML = `${text}${why ? ` <span class="rp-why">${h(short(why))}</span>${short(why) === why.trim() ? '' : ' <button type="button" class="link" id="rp-more">Why?</button>'}` : ''}`;
      note = why;
      $('#rp-note').hidden = true;
    }
    $('#rp-clock').textContent = `${day(f.real)}, ${clock(f.real)}`;
    $('#rp-seek').value = Math.round((t / line.length) * 1000);
    $('#rp-seek').setAttribute('aria-valuetext', $('#rp-now').textContent);
    const step = line.segs.slice(0, f.index + 1).filter(s => s.kind === 'work').length - 1;
    if (step !== shownStep) {
      shownStep = step;
      for (const b of root.querySelectorAll('[data-step]')) b.setAttribute('aria-current', Number(b.dataset.step) === step ? 'step' : 'false');
    }
    $('#rp-play').textContent = playing ? 'Pause' : t >= line.length ? 'Play again' : 'Play';
  }

  function tick(stamp) {
    if (!playing) return;
    t = Math.min(line.length, t + ((stamp - before) / 1000) * speed);
    before = stamp;
    if (t >= line.length) playing = false;
    paint();
    if (playing) requestAnimationFrame(tick);
  }
  function play(on) {
    if (!line?.segs.length) return;
    if (on && t >= line.length) t = 0;
    const was = playing;
    playing = on;
    paint();
    if (on && !was) { before = performance.now(); requestAnimationFrame(tick); }
  }
  const seek = to => { t = Math.max(0, Math.min(line?.length || 0, to)); paint(); };

  async function read(id) {
    const mine = ++asked;
    const r = sample ? { data: SAMPLE } : await load(`/api/work-log/${encodeURIComponent(id)}`);
    if (mine !== asked) return null;
    if (!r.data) { $('#rp-stage').innerHTML = `<p class="rp-empty">${h(r.error)}</p>`; return null; }
    return readLog(r.data);
  }
  async function choose(id) {
    playing = false; clearInterval(timer);
    ticket = id;
    $('#rp-title').textContent = titleOf(tickets.find(x => x.id === id) || { id });
    for (const b of root.querySelectorAll('[data-ticket]')) b.setAttribute('aria-current', String(b.dataset.ticket === id));
    const got = await read(id);
    if (!got) return;
    log = got; line = timeline(log); t = 0; shownStep = -2;
    drawStage(); drawSteps(); paint();
    if (line.segs.length && !calm.matches) play(true);
    // A ticket still being worked on grows while you watch: new steps play when the replay reaches them.
    if (line.ending.cls === 'working') timer = setInterval(async () => {
      const more = await read(ticket);
      if (!more || root.hidden) return;
      const caught = t >= line.length && !playing, count = line.segs.length, agents = line.agents.length;
      log = more; line = timeline(log);
      if (line.agents.length !== agents) drawStage();
      if (line.segs.length !== count) { drawSteps(); shownStep = -2; if (caught) return play(true); }
      if (caught) t = line.length;
      paint();
      if (line.ending.cls !== 'working') clearInterval(timer);
    }, 5000);
  }

  async function open(want = null) {
    back = document.activeElement;
    root.hidden = false; app.inert = true;
    $('#rp-close').focus();
    const r = sample ? { data: [{ id: 'tkt_sample', request: 'Sample ticket with one step sent back', hops: [{}], created: at(0, 0) }] } : await load(SOURCES.tickets);
    tickets = (r.data || []).filter(x => x.hops?.length);
    if (!tickets.length) { $('#rp-stage').innerHTML = `<p class="rp-empty">${h(r.error || 'No tickets to replay yet.')}</p>`; return; }
    if (want && !tickets.some(x => x.id === want)) tickets.unshift({ id: want, request: want, hops: [{}] });
    $('#rp-tickets').innerHTML = tickets.map(x => `<button type="button" class="rp-ticket" data-ticket="${h(x.id)}"><b>${h(titleOf(x))}</b><span>${h([x.workspace, `${x.hops.length} ${x.hops.length === 1 ? 'step' : 'steps'}`, x.state === 'open' ? 'running now' : x.state].filter(Boolean).join(' · '))}</span></button>`).join('');
    const first = want || (tickets.find(x => x.state === 'done') || tickets[0]).id;
    await choose(first);
  }
  function close() { playing = false; asked++; clearInterval(timer); root.hidden = true; app.inert = false; back?.focus?.(); }

  $('#rp-close').onclick = close;
  $('#rp-play').onclick = () => play(!playing);
  $('#rp-seek').oninput = e => { const to = (e.target.value / 1000) * (line?.length || 0); play(false); seek(to); }; // read first: pausing redraws the slider
  $('#rp-problem').onclick = () => {
    const bad = (line?.segs || []).filter(s => s.kind === 'work' && resultOf(s.step) === 'fail');
    const next = bad.find(s => s.t1 - 0.05 > t + 0.01) || bad[0];
    if (next) { play(false); seek(next.t1 - 0.05); }
  };
  root.addEventListener('click', e => {
    const picked = e.target.closest('[data-ticket]');
    if (picked) choose(picked.dataset.ticket);
    const jump = e.target.closest('[data-jump]'), fast = e.target.closest('[data-speed]');
    if (e.target.closest('#rp-more')) { play(false); $('#rp-note').textContent = note; $('#rp-note').hidden = !$('#rp-note').hidden; }
    if (jump) { seek(Number(jump.dataset.jump)); play(true); }
    if (fast) { speed = Number(fast.dataset.speed); for (const b of root.querySelectorAll('[data-speed]')) b.setAttribute('aria-pressed', String(b === fast)); }
  });
  // The page's own keys (S for status, X for stop) must not reach a live agent from here.
  addEventListener('keydown', e => {
    if (root.hidden) return;
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === ' ' && !e.target.closest?.('button, select, summary')) { e.preventDefault(); play(!playing); }
  }, true);
  addEventListener('resize', () => { if (!root.hidden && line) { drawStage(); paint(); } });
  return { open, close };
}
