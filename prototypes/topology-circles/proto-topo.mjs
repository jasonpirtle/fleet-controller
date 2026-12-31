// Prototype picture only: reads the fleet through the page's own read routes, writes one HTML file.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const M = await import(pathToFileURL('C:/claude/fleet-controller/public/controller-map.js'));
const OUT = process.argv[2], now = Date.now(), KEEP = 60 * 60_000;
const get = async p => { try { return (await (await fetch(`http://127.0.0.1:8880${p}`)).json()).data ?? []; } catch { return []; } };
const [agents, context, usage, tickets, handshakes, launches, drivers] = await Promise.all(['/api/agents', '/api/context', '/api/usage', '/api/tickets', '/api/handshakes', '/api/launches', '/api/drivers'].map(get));
const all = M.stations({ agents, context, usage, tickets, handshakes, launches, drivers }, now);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const HUE = { plan: '#a78bfa', build: '#38bdf8', test: '#34d399', accept: '#f472b6', support: '#94a3b8', you: '#eef1f6' };
const STAGE = { pm: 'plan', be: 'build', fe: 'build', pe: 'build', pt: 'test', po: 'accept' };
const JOB = { pm: 'product manager', be: 'backend', fe: 'frontend', pe: 'product engineer', pt: 'tester', po: 'product owner' };
const R = 34, STEP = 178, ROW = 210, nodes = [], edges = [], labels = [];

const shown = tickets.filter(t => ['open', 'blocked'].includes(t.state) || (t.state === 'done' && now - Date.parse(t.finished) < KEEP));
const chains = shown.map(t => {
  const seats = [], links = [];
  let prev = null;
  for (const h of t.hops || []) {
    if (!seats.includes(h.agent)) seats.push(h.agent);
    if (prev && prev !== h.agent) { const k = links.find(l => l.a === prev && l.b === h.agent); if (k) { k.n += 1; k.at = h.started; } else links.push({ a: prev, b: h.agent, n: 1, at: h.started }); }
    prev = h.agent;
  }
  return { t, seats, links, last: t.hops?.at(-1), newest: links.reduce((m, l) => (!m || l.at >= m.at ? l : m), null) };
});
const right = chains.filter((_, i) => i % 2 === 0), left = chains.filter((_, i) => i % 2 === 1);
const longest = side => Math.max(0, ...side.map(c => c.seats.length));
const W = Math.max(1071, 2 * (150 + Math.max(longest(right), longest(left)) * STEP));
const rows = Math.max(right.length, left.length, 1), midY = 60 + rows * ROW / 2 + 20, cx = W / 2;
nodes.push({ id: 'jay', x: cx, y: midY, name: 'Jay', sub: 'asks and decides', hue: HUE.you, init: 'JP', big: true });
for (const [side, dir] of [[right, 1], [left, -1]]) side.forEach((c, i) => {
  const y = midY + (i - (side.length - 1) / 2) * ROW, open = c.t.state === 'open';
  const at = j => cx + dir * (170 + j * STEP);
  c.seats.forEach((s, j) => {
    const live = open && c.last?.agent === s && c.last.state === 'running';
    nodes.push({ id: `${c.t.id}:${s}`, x: at(j), y, name: s, sub: live ? 'Working' : 'Done', job: JOB[s], hue: HUE[STAGE[s]] || HUE.support, init: s.toUpperCase(), live, quiet: !live && !open, done: !live });
  });
  edges.push({ a: 'jay', b: `${c.t.id}:${c.seats[0]}`, quiet: !open });
  for (const l of c.links) edges.push({ a: `${c.t.id}:${l.a}`, b: `${c.t.id}:${l.b}`, n: l.n, back: c.seats.indexOf(l.b) < c.seats.indexOf(l.a), skip: Math.abs(c.seats.indexOf(l.b) - c.seats.indexOf(l.a)), hot: open && l === c.newest, quiet: !open });
  const title = (c.t.request || '').split('\n')[0].replace(/:? https?:\S+/, '').replace(/ \(\d{4}-\d\d-\d\d\)/, '');
  labels.push({ x: (at(0) + at(c.seats.length - 1)) / 2, y: y - 82, text: cut(title, 62), sub: `${c.t.workspace} · ${open ? c.t.stage : c.t.state}` });
});
// Named agents: those in recent messages join Jay's map; the rest are the idle group.
const talk = M.lines(M.moves({ tickets: [], handshakes }), now);
const named = all.filter(s => !s.seat && s.id !== M.HUMAN);
const busy = named.filter(s => talk.some(l => l.from === s.id || l.to === s.id) || s.state === 'working');
const rest = named.filter(s => !busy.includes(s)).sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
let base = 60 + rows * ROW + 95;
const place = (s, x, y, quiet) => nodes.push({ id: s.id, x, y, name: s.name, sub: s.state === 'working' ? 'Working' : s.tokensKnown === false || s.tokens === null ? 'Idle' : `Idle · ${Math.round(100 * s.tokens / (s.limit || 150000))}%`, hue: HUE[s.column] || HUE.support, init: M.initials ? M.initials(s.name) : s.name.slice(0, 2).toUpperCase(), used: s.tokens ? s.tokens / (s.limit || 150000) : 0, live: s.state === 'working', quiet });
busy.forEach((s, i) => { place(s, cx + (i - (busy.length - 1) / 2) * STEP, base, false); edges.push({ a: 'jay', b: s.id, msg: true }); });
if (busy.length) base += 150;
const per = Math.floor((W - 60) / 128), divider = base - 62;
rest.forEach((s, i) => { const inRow = Math.min(per, rest.length - Math.floor(i / per) * per); place(s, cx + ((i % per) - (inRow - 1) / 2) * 128, base + 20 + Math.floor(i / per) * 128, true); });
const H = base + 20 + Math.ceil(rest.length / per) * 128;

const P = new Map(nodes.map(n => [n.id, n]));
const line = e => {
  const a = P.get(e.a), b = P.get(e.b); if (!a || !b) return '';
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
  const bend = e.back ? 62 * e.skip : e.skip > 1 ? -62 * (e.skip - 1) : 0;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 + bend;
  const rim = (n, tx, ty, gap) => { const q = Math.hypot(tx - n.x, ty - n.y) || 1, r = (n.big ? 44 : R) + gap; return [n.x + (tx - n.x) / q * r, n.y + (ty - n.y) / q * r]; };
  const [x1, y1] = rim(a, mx, my, 6), [x2, y2] = rim(b, mx, my, 11);
  const kind = e.msg ? 'msg' : e.back ? 'back' : 'go';
  return `<path class="e ${kind}${e.hot ? ' hot' : ''}${e.quiet ? ' quiet' : ''}" d="M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}" marker-end="url(#m-${kind})"/>${e.n > 1 ? `<text class="n" x="${mx}" y="${(a.y + b.y) / 2 + bend / 2 + (bend > 0 ? 14 : -8)}">×${e.n}</text>` : ''}`;
};
const node = n => {
  const r = n.big ? 44 : R, ring = 2 * Math.PI * (r + 5), u = Math.min(1, n.used || 0);
  return `<g class="a${n.quiet ? ' quiet' : ''}${n.done && !n.quiet ? ' done' : ''}" transform="translate(${n.x} ${n.y})">
  ${n.live ? `<circle r="${r + 13}" fill="${n.hue}" opacity=".13"/><circle class="turn" r="${r + 13}" stroke="${n.hue}"/>` : ''}
  <circle r="${r + 5}" class="track"/>${u ? `<circle r="${r + 5}" class="used" stroke="${u >= .8 ? '#f59e0b' : n.hue}" stroke-dasharray="${u * ring} ${ring}" transform="rotate(-90)"/>` : ''}
  <circle r="${r}" class="body" stroke="${n.hue}"/><text class="i" dy="7" fill="${n.hue}">${esc(n.init)}</text>
  <text class="nm" y="${r + 25}">${esc(cut(n.name, 16))}</text><text class="st${n.live ? ' on' : ''}" y="${r + 41}">${esc(n.sub)}</text></g>`;
};
const key = [['Plan', 'plan'], ['Build', 'build'], ['Test', 'test'], ['Accept', 'accept'], ['Support', 'support']].map(([t, k], i) => `<g transform="translate(${20 + i * 84} 24)"><circle r="6" fill="none" stroke="${HUE[k]}" stroke-width="3"/><text class="k" x="13" y="4">${t}</text></g>`).join('');
fs.writeFileSync(OUT, `<!doctype html><meta charset="utf-8"><title>Topology prototype</title><style>
body{margin:0;background:#0a0c10;font:13px "Segoe UI",system-ui,sans-serif;background-image:radial-gradient(rgba(255,255,255,.07) 1px,transparent 1px);background-size:22px 22px}
svg{display:block;margin:auto}text{text-anchor:middle;fill:#e8ebf2}.k{text-anchor:start;fill:#9aa3b5;font-size:12px}
.body{fill:#141923;stroke-width:3}.track{fill:none;stroke:#ffffff14;stroke-width:5}.used{fill:none;stroke-width:5;stroke-linecap:round}
.turn{fill:none;stroke-width:2.5;stroke-dasharray:16 11;stroke-linecap:round}
.i{font-size:19px;font-weight:700}.nm{font-size:14px;font-weight:600}.st{font:12px Consolas,monospace;fill:#9aa3b5}.st.on{fill:#7dd3fc}
.a.quiet{opacity:.5}.a.done{opacity:.8}
.e{fill:none;stroke-width:2.5;stroke-linecap:round}.go{stroke:#38bdf8;opacity:.65}.back{stroke:#f59e0b;stroke-dasharray:7 6;opacity:.8}.msg{stroke:#a78bfa;stroke-dasharray:5 6;opacity:.6}
.e.hot{stroke-width:4;opacity:1}.e.quiet{opacity:.32}.n{font:12px Consolas,monospace;fill:#cbd2e0}
.t{font-size:13px;font-weight:600}.ts{font:11px Consolas,monospace;fill:#8b94a7}.dv{stroke:#ffffff1c}</style>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${[['go', '#38bdf8'], ['back', '#f59e0b'], ['msg', '#a78bfa']].map(([k, c]) => `<marker id="m-${k}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 10 5 0 10z" fill="${c}"/></marker>`).join('')}</defs>
${key}${edges.map(line).join('')}${nodes.map(node).join('')}
${labels.map(l => `<text class="t" x="${l.x}" y="${l.y}">${esc(l.text)}</text><text class="ts" x="${l.x}" y="${l.y + 16}">${esc(l.sub)}</text>`).join('')}
<line class="dv" x1="30" x2="${W - 30}" y1="${divider}" y2="${divider}"/><text class="k" x="30" y="${divider - 8}">Idle (${rest.length})</text></svg>`);
console.log(JSON.stringify({ W, H, tickets: shown.map(t => [t.id, t.state, t.hops.length]), busy: busy.map(s => s.id), idle: rest.length, edges: edges.length }));
