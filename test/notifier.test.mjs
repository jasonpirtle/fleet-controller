import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createController } from '../server.mjs';
import { PS_TOAST_SCRIPT, createNotifier, sendWindowsToast } from '../notifier.mjs';

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));

function tempState(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-notify-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'state.json');
}

function fakeFleet(t, initial = {}) {
  const state = {
    inbox: { session_id: 'ses_human-supervisor_inbox_home', data: [] },
    permissions: { data: [] },
    tickets: { data: [] },
    handshakes: { data: [] },
    agents: { data: [{ agent: 'anvil' }, { agent: 'wire' }, { agent: 'opencode-pm' }] },
    ...initial,
  };
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    const map = {
      '/agents/human-supervisor/inbox': state.inbox,
      '/permissions': state.permissions,
      '/tickets': state.tickets,
      '/handshakes': state.handshakes,
      '/agents': state.agents,
    };
    if (!map[p]) { res.writeHead(404); return res.end('{"error":"not found"}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(map[p]));
  });
  return {
    state,
    async url() {
      const port = await listen(server);
      t.after(() => { server.closeAllConnections(); server.close(); });
      return `http://127.0.0.1:${port}`;
    },
  };
}

test('first run sends one summary, unchanged sends nothing, restart with same state sends nothing', async t => {
  const fleet = fakeFleet(t, {
    inbox: {
      session_id: 'ses_human-supervisor_inbox_home',
      data: [{ id: 'msg_1', time: { created: 1000 }, payload: { text: 'From: anvil\nFirst line\nSecret body line 2' } }],
    },
    permissions: { data: [{ id: 'per_1', title: 'anvil wants to run: npm test' }] },
  });
  const statePath = tempState(t);
  const sent = [];
  const fleetUrl = await fleet.url();
  const n1 = createNotifier({ fleetUrl, statePath, platform: 'win32', env: {}, sendToast: async m => sent.push(m) });

  await n1.check();
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /2 items need you/);
  assert.ok(!sent[0].body.includes('Secret body line 2'));

  await n1.check();
  assert.equal(sent.length, 1);

  // Restart with the same state file: must not repeat old items.
  const n2 = createNotifier({ fleetUrl, statePath, platform: 'win32', env: {}, sendToast: async m => sent.push(m) });
  await n2.check();
  assert.equal(sent.length, 1);
});

test('new single item names sender and topic without full body; multiple new items send one count; duplicate notifies once', async t => {
  const fleet = fakeFleet(t);
  const statePath = tempState(t);
  const sent = [];
  const fleetUrl = await fleet.url();
  const notifier = createNotifier({ fleetUrl, statePath, platform: 'win32', env: {}, sendToast: async m => sent.push(m) });

  // First run empty -> no notification, initialized.
  await notifier.check();
  assert.equal(sent.length, 0);

  // New inbox message -> sender + topic only, never body line 2.
  fleet.state.inbox.data.push({
    id: 'msg_2',
    time: { created: 2000 },
    payload: { text: 'From: opencode-pm\nNeed choice on layout\nFull body line two should not be in toast' },
  });
  fleet.state.handshakes.data.push({
    msg_id: 'send_2',
    item_id: 'msg_2',
    sender: 'opencode-pm',
    recipient: 'human-supervisor',
    state: 'sent',
    topic: 'Need choice on layout',
    created_at: 2000,
  });
  await notifier.check();
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /opencode-pm/);
  assert.match(sent[0].body, /Need choice on layout/);
  assert.ok(!sent[0].body.includes('Full body line two'));

  // New approval and new blocked ticket in one check -> single notification with count 2.
  fleet.state.permissions.data.push({ id: 'per_2', title: 'wire wants to run: git push' });
  fleet.state.tickets.data.push({ id: 'tkt_9', state: 'blocked', error: 'Need decision', hops: [{ agent: 'wire' }] });
  await notifier.check();
  assert.equal(sent.length, 2);
  assert.match(sent[1].title, /2 new items/);
});

test('rules-only inbox items do not notify, off setting and non-Windows do nothing', async t => {
  const fleet = fakeFleet(t, {
    inbox: {
      session_id: 'ses_human-supervisor_inbox_home',
      data: [{ id: 'msg_r', time: { created: 1000 }, payload: { text: 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- r\n---' } }],
    },
  });
  const fleetUrl = await fleet.url();
  const sent = [];

  const rulesCheck = createNotifier({ fleetUrl, statePath: tempState(t), platform: 'win32', env: {}, sendToast: async m => sent.push(m) });
  await rulesCheck.check();
  assert.equal(sent.length, 0);

  fleet.state.permissions.data.push({ id: 'per_x', title: 'anvil wants to run: ls' });
  const offCheck = createNotifier({ fleetUrl, statePath: tempState(t), platform: 'win32', env: { FLEET_CONTROLLER_NOTIFY: 'off' }, sendToast: async m => sent.push(m) });
  await offCheck.check();
  assert.equal(sent.length, 0);

  const linuxCheck = createNotifier({ fleetUrl, statePath: tempState(t), platform: 'linux', env: {}, sendToast: async m => sent.push(m) });
  await linuxCheck.check();
  assert.equal(sent.length, 0);
});

test('hostile text reaches PowerShell only through environment and command string never changes', async () => {
  const calls = [];
  const execFileImpl = (file, args, opts, cb) => { calls.push({ file, args, opts }); cb(null); };

  await sendWindowsToast({ title: 'Message from anvil', body: 'Normal topic' }, { execFileImpl, platform: 'win32', env: {} });
  await sendWindowsToast({ title: "'; Remove-Item x; $(calc)", body: "'; Remove-Item x; $(calc)" }, { execFileImpl, platform: 'win32', env: {} });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].file, 'powershell.exe');
  assert.deepEqual(calls[0].args, calls[1].args);
  assert.equal(calls[0].args.at(-1), PS_TOAST_SCRIPT);
  assert.ok(!calls[1].args.join(' ').includes('Remove-Item'));
  assert.equal(calls[1].opts.env.FLEET_NOTIFY_TITLE, "'; Remove-Item x; $(calc)");
  assert.equal(calls[1].opts.env.FLEET_NOTIFY_BODY, "'; Remove-Item x; $(calc)");

  // Non-Windows or disabled never calls execFileImpl.
  assert.equal(await sendWindowsToast({ title: 'a', body: 'b' }, { execFileImpl, platform: 'darwin', env: {} }), false);
  assert.equal(await sendWindowsToast({ title: 'a', body: 'b' }, { execFileImpl, platform: 'win32', env: { FLEET_CONTROLLER_NOTIFY: 'off' } }), false);
  assert.equal(calls.length, 2);
});

test('failing notifier logs once, server checks with no page open and keeps serving the page', async t => {
  const fleet = fakeFleet(t, {
    permissions: { data: [{ id: 'per_fail', title: 'anvil wants to run: test' }] },
  });
  const logs = [];
  const statePath = tempState(t);
  const app = createController({
    fleetUrl: await fleet.url(),
    notifyStatePath: statePath,
    notifyPlatform: 'win32',
    notifyEnv: {},
    notifyIntervalMs: 25,
    notifyLog: msg => logs.push(msg),
    notify: async () => { throw new Error('powershell boom'); },
  });
  const port = await listen(app);
  t.after(() => { app.closeAllConnections(); app.close(); });

  await new Promise(r => setTimeout(r, 80));
  fleet.state.permissions.data.push({ id: 'per_fail_2', title: 'wire wants to run: test2' });
  await new Promise(r => setTimeout(r, 80));

  assert.equal(logs.length, 1);
  assert.match(logs[0], /powershell boom/);

  const page = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(page.status, 200);
});
