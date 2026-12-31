import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { ROUTES, createController, fleetOrigin } from '../server.mjs';
import { CONTRACT, problems } from '../scripts/check-fleet.mjs';
import { SOURCES, connectionText, h, load } from '../public/controller-api.js';

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
async function start(t, handler = (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"data":[]}'); }, opts = {}) {
  const seen = [];
  const fleet = http.createServer((req, res) => { seen.push(`${req.method} ${req.url}`); handler(req, res); });
  const app = createController({ fleetUrl: `http://127.0.0.1:${await listen(fleet)}`, ...opts });
  const port = await listen(app);
  t.after(() => { for (const s of [app, fleet]) { s.closeAllConnections(); s.close(); } });
  return { base: `http://127.0.0.1:${port}`, port, seen };
}

test('the page and every file it asks for are served', async t => {
  const { base, seen } = await start(t);
  const page = await fetch(base);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  for (const [, ref] of (await page.text()).matchAll(/(?:src|href)="(\/[^"]+)"/g)) assert.equal((await fetch(new URL(ref, base))).status, 200, ref);
  const dir = new URL('../public/', import.meta.url);
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    for (const [, ref] of fs.readFileSync(new URL(f, dir), 'utf8').matchAll(/(?:from |import\()'\.\/([^']+)'/g)) assert.equal((await fetch(`${base}/${ref}`)).status, 200, `${f} -> ${ref}`);
  }
  assert.deepEqual(seen, []);
});

test('the page reads only proxied routes, and each reaches its fleet-api route', async t => {
  const { base, seen } = await start(t);
  for (const p of Object.values(SOURCES)) assert.ok(ROUTES.has(p), p);
  for (const p of ROUTES.keys()) assert.equal((await fetch(base + p)).status, 200);
  assert.deepEqual(seen, [...ROUTES.values()].map(p => `GET ${p}`));
  assert.equal((await fetch(`${base}/avatars/nexus7.jpg`)).status, 200);
  assert.equal(seen.at(-1), 'GET /avatars/nexus7.jpg');
});

test('anything else, and every write, stops here', async t => {
  const { base, seen } = await start(t);
  for (const p of ['/api/sessions', '/api/homes', '/server.mjs', '/..%2fpackage.json', '/avatars/a%2Fb.jpg', '/avatars/x.svg', '/avatars/x.yml']) assert.equal((await fetch(base + p)).status, 404, p);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await fetch(`${base}/api/agents`, { method })).status, 405);
  assert.deepEqual(seen, []);
});

test('a foreign host is refused, and fleet-api must be on this machine', async t => {
  const { port } = await start(t);
  const status = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { host: 'evil.example' } }, r => { r.resume(); resolve(r.statusCode); }).on('error', reject);
  });
  assert.equal(status, 403);
  for (const bad of ['http://example.com', 'https://127.0.0.1', 'http://127.0.0.1.example.com']) assert.throws(() => fleetOrigin(bad));
});

test('fleet-api failing or hanging is shown, not thrown', async t => {
  const failing = await start(t, (req, res) => { res.writeHead(409); res.end('{"error":"no store"}'); });
  assert.deepEqual(await load(`${failing.base}/api/tickets`), { error: 'no store', offline: false });
  const hung = await start(t, () => {}, { timeoutMs: 100 });
  const down = await load(`${hung.base}/api/agents`);
  assert.equal(down.offline, true);
  assert.equal(connectionText(down).state, 'offline');
  assert.equal(connectionText({ body: { ok: true } }).state, 'online');
  assert.equal(h('<b a="1">'), '&#60;b a=&#34;1&#34;&#62;');
});

test('every proxied route has a contract, and it catches drift', () => {
  assert.deepEqual(Object.keys(CONTRACT).sort(), [...ROUTES.values()].sort());
  assert.deepEqual(problems('/drivers', 200, { data: [{ name: 'a' }] }), ['missing field: sessions']);
  assert.deepEqual(problems('/drivers', 200, []), ['data is not a list']);
  assert.deepEqual(problems('/agents/human-supervisor/inbox', 200, { data: [] }), ['missing field: session_id']);
  assert.deepEqual(problems('/agents/human-supervisor/inbox', 200, { session_id: 'ses_x', data: [{ id: '1' }] }), ['missing field: time', 'missing field: payload']);
  assert.deepEqual(problems('/agents/human-supervisor/inbox', 200, { session_id: 'ses_x', data: [{ id: '1', time: { created: 1 }, payload: { text: 'hi' } }] }), []);
  assert.deepEqual(problems('/teams/a-team', 200, { data: { name: 'a-team', source: 'aios', description: 'Roster', seats: [{ role: 'be', pin: ['anvil'] }, { role: 'sup', count: 1 }] } }), []);
  assert.deepEqual(problems('/teams/a-team', 200, { data: ['anvil'] }), ['team data.seats is not a list']);
  assert.deepEqual(problems('/teams/a-team', 200, { members: ['anvil'] }), ['team data.seats is not a list']);
});

test('load extracts pinned A-TEAM members and tolerates seats without pins', async () => {
  const got = await load('/api/teams/a-team', async () => ({
    ok: true, status: 200, json: async () => ({ data: { seats: [{ pin: ['anvil', 'wire'] }, { role: 'sup' }] } }),
  }));
  assert.deepEqual(got, { data: ['anvil', 'wire'] });
  const bad = await load('/api/teams/a-team', async () => ({
    ok: true, status: 200, json: async () => ({ data: { name: 'a-team' } }),
  }));
  assert.match(bad.error, /unexpected reply/);
});

test('load keeps session_id when returned by inbox', async t => {
  const got = await load('/api/inbox', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ session_id: 'ses_human-supervisor_inbox_home', data: [{ id: 'm1' }] }),
  }));
  assert.deepEqual(got, { data: [{ id: 'm1' }], session_id: 'ses_human-supervisor_inbox_home' });
});

test('a profile write can set the model and nothing else', async t => {
  const { base, seen } = await start(t);
  const patch = set => fetch(`${base}/api/agents/a/profile`, { method: 'PATCH', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ version: 'v', set }) }).then(r => r.status);
  for (const bad of [{ model: 'x/y', roles: [] }, { roles: [] }, {}, null, ['model'], 'model', { model: {} }]) assert.equal(await patch(bad), 400, JSON.stringify(bad));
  assert.deepEqual(seen, []);
  assert.equal(await patch({ model: 'x/y' }), 200);
});
