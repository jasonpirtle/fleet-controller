import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createController } from '../server.mjs';
import { PS_TOAST_SCRIPT, TOAST_APP_ID, createNotifier, sendWindowsToast } from '../notifier.mjs';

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

  // Restart with the same state file: must not repeat old items, even above 2000 waiting items.
  const n2 = createNotifier({ fleetUrl, statePath, platform: 'win32', env: {}, sendToast: async m => sent.push(m) });
  await n2.check();
  assert.equal(sent.length, 1);
});

test('unchanged restart with 2005 waiting items sends nothing; forgotten only after leaving the list', async t => {
  const many = Array.from({ length: 2005 }, (_, i) => ({
    id: `msg_${i}`,
    time: { created: 1000 + i },
    payload: { text: `From: anvil\nWaiting item ${i}` },
  }));
  const fleet = fakeFleet(t, { inbox: { session_id: 'ses_custom', data: many } });
  const statePath = tempState(t);
  const sent = [];
  const fleetUrl = await fleet.url();

  const n1 = createNotifier({ fleetUrl, statePath, platform: 'win32', env: {}, sendToast: async m => sent.push(m) });
  await n1.check();
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /2005 items need you/);

  const n2 = createNotifier({ fleetUrl, statePath, platform: 'win32', env: {}, sendToast: async m => sent.push(m) });
  await n2.check();
  assert.equal(sent.length, 1);

  // Remove one item from the list; remaining 2004 stay quiet across another restart.
  fleet.state.inbox.data.shift();
  const n3 = createNotifier({ fleetUrl, statePath, platform: 'win32', env: {}, sendToast: async m => sent.push(m) });
  await n3.check();
  assert.equal(sent.length, 1);
});

test('new single item names sender and topic without body; one-line message without topic hides its text; multiple send count; duplicate notifies once', async t => {
  const fleet = fakeFleet(t);
  const statePath = tempState(t);
  const sent = [];
  const fleetUrl = await fleet.url();
  const notifier = createNotifier({ fleetUrl, statePath, platform: 'win32', env: {}, sendToast: async m => sent.push(m) });

  // First run empty -> no notification, initialized.
  await notifier.check();
  assert.equal(sent.length, 0);

  // One-line message with no topic -> says "New message from <agent>" and shows none of the text.
  fleet.state.inbox.data.push({
    id: 'msg_oneline',
    time: { created: 1500 },
    payload: { text: 'From: anvil\nSecret one-line message body' },
  });
  await notifier.check();
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /^New message from anvil$/);
  assert.ok(!sent[0].title.includes('Secret') && !sent[0].body.includes('Secret'));

  // Message with explicit Topic header + tracked handshake duplicate -> names sender & topic once, never body.
  fleet.state.inbox.data.push({
    id: 'msg_2',
    time: { created: 2000 },
    payload: { text: 'From: opencode-pm | Topic: Layout decision\nFirst line of body\nFull body line two should not be in toast' },
  });
  fleet.state.handshakes.data.push({
    msg_id: 'send_2',
    item_id: 'msg_2',
    sender: 'opencode-pm',
    recipient: 'human-supervisor',
    state: 'sent',
    topic: 'Layout decision',
    created_at: 2000,
  });
  await notifier.check();
  assert.equal(sent.length, 2);
  assert.match(sent[1].title, /opencode-pm/);
  assert.match(sent[1].body, /Layout decision/);
  assert.ok(!sent[1].body.includes('Full body line two') && !sent[1].body.includes('First line of body'));

  // New approval and new blocked ticket in one check -> single notification with count 2.
  fleet.state.permissions.data.push({ id: 'per_2', title: 'wire wants to run: git push' });
  fleet.state.tickets.data.push({ id: 'tkt_9', state: 'blocked', error: 'Need decision', hops: [{ agent: 'wire' }] });
  await notifier.check();
  assert.equal(sent.length, 3);
  assert.match(sent[2].title, /2 new items/);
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
  assert.match(PS_TOAST_SCRIPT, /\$ErrorActionPreference = 'Stop'/);
  assert.ok(PS_TOAST_SCRIPT.includes(TOAST_APP_ID));
  assert.equal(calls[0].opts.windowsHide, true);
  assert.ok(!calls[1].args.join(' ').includes('Remove-Item'));
  assert.equal(calls[1].opts.env.FLEET_NOTIFY_TITLE, "'; Remove-Item x; $(calc)");
  assert.equal(calls[1].opts.env.FLEET_NOTIFY_BODY, "'; Remove-Item x; $(calc)");

  // Non-Windows or disabled never calls execFileImpl; execFile error rejects cleanly.
  assert.equal(await sendWindowsToast({ title: 'a', body: 'b' }, { execFileImpl, platform: 'darwin', env: {} }), false);
  assert.equal(await sendWindowsToast({ title: 'a', body: 'b' }, { execFileImpl, platform: 'win32', env: { FLEET_CONTROLLER_NOTIFY: 'off' } }), false);
  assert.equal(calls.length, 2);
  await assert.rejects(
    () => sendWindowsToast({ title: 'a', body: 'b' }, { execFileImpl: (_f, _a, _o, cb) => cb(new Error('toast failed')), platform: 'win32', env: {} }),
    /toast failed/,
  );
});

test('alerts never expose escalation body without topic; malformed responses keep seen state across restarts', async t => {
  const fleet = fakeFleet(t);
  const localAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-appdata-'));
  t.after(() => fs.rmSync(localAppData, { recursive: true, force: true }));
  const sent = [];
  const fleetUrl = await fleet.url();

  const n1 = createNotifier({ fleetUrl, platform: 'win32', env: { LOCALAPPDATA: localAppData }, sendToast: async m => sent.push(m) });
  await n1.check();
  assert.equal(sent.length, 0);

  // Alert without explicit topic -> hides escalation details.
  fleet.state.inbox.data.push({
    id: 'msg_alert_notopic',
    time: { created: 1000 },
    payload: { text: 'From: fleet-api\nESCALATION send_1: wire missed.\n- intended recipient: wire (lane claude-cli)\nSecret escalation body' },
  });
  await n1.check();
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /Alert from fleet-api \(wire\)/);
  assert.equal(sent[0].body, 'Needs your attention');
  assert.ok(!sent[0].body.includes('Secret escalation body') && !sent[0].body.includes('ESCALATION'));

  // Malformed 200 payload from fleet-api -> treated as offline, does not wipe seen state.
  const prevInbox = fleet.state.inbox;
  fleet.state.inbox = { error: 'temporary glitch' };
  const badRes = await n1.check();
  assert.deepEqual(badRes, { offline: true });

  // Recovery + restart -> does not repeat msg_alert_notopic; state saved under env.LOCALAPPDATA.
  fleet.state.inbox = prevInbox;
  const n2 = createNotifier({ fleetUrl, platform: 'win32', env: { LOCALAPPDATA: localAppData }, sendToast: async m => sent.push(m) });
  await n2.check();
  assert.equal(sent.length, 1);
  assert.ok(fs.existsSync(path.join(localAppData, 'fleet-controller', 'notify-state.json')));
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
