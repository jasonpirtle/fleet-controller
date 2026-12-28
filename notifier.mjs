// Windows desktop toast notifications for new items needing human-supervisor.
// Uses built-in PowerShell WinRT toast APIs with zero external dependencies.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { needs } from './public/controller-map.js';

export const ALLOWED_INBOX_SESSION = 'ses_human-supervisor_inbox_home';

export const PS_TOAST_SCRIPT = [
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null',
  '$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
  "$nodes = $xml.GetElementsByTagName('text')",
  '$nodes.Item(0).AppendChild($xml.CreateTextNode($env:FLEET_NOTIFY_TITLE)) > $null',
  '$nodes.Item(1).AppendChild($xml.CreateTextNode($env:FLEET_NOTIFY_BODY)) > $null',
  '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
  "$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show($toast)',
].join('; ');

const NOTIFY_KINDS = new Set(['Approval', 'Blocked', 'Inbox', 'Alert', 'Question']);
const MAX_SEEN = 2000;

export function isNotifyDisabled(value) {
  return ['off', 'false', '0'].includes(String(value ?? '').trim().toLowerCase());
}

export function defaultStatePath(env = process.env) {
  const dir = env.LOCALAPPDATA || os.tmpdir();
  return path.join(dir, 'fleet-controller', 'notify-state.json');
}

const singleLine = (text, max = 100) => {
  const clean = String(text ?? '').replace(/[\0\r\n]+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

/** Send one Windows toast via PowerShell, passing all text strictly through env vars. */
export function sendWindowsToast({ title, body }, { execFileImpl = execFile, platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32' || isNotifyDisabled(env.FLEET_CONTROLLER_NOTIFY)) return Promise.resolve(false);
  const safeTitle = String(title ?? '').replace(/\0/g, '').slice(0, 120);
  const safeBody = String(body ?? '').replace(/\0/g, '').slice(0, 240);
  return new Promise((resolve, reject) => {
    execFileImpl(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', PS_TOAST_SCRIPT],
      { env: { ...env, FLEET_NOTIFY_TITLE: safeTitle, FLEET_NOTIFY_BODY: safeBody }, timeout: 10_000, windowsHide: true },
      err => (err ? reject(err) : resolve(true)),
    );
  });
}

function keysOf(item) {
  const keys = [item.key || `${item.kind}:${item.id}`];
  if (item.handshakeId) keys.push(`question:${item.handshakeId}`);
  return keys;
}

function formatSingle(item) {
  if (item.kind === 'Inbox') {
    return { title: `Message from ${singleLine(item.sender || 'agent', 48)}`, body: singleLine(item.topic || item.text) };
  }
  if (item.kind === 'Alert') {
    const who = item.aboutAgent ? ` (${singleLine(item.aboutAgent, 32)})` : '';
    return { title: `Alert from ${singleLine(item.sender || 'fleet-api', 40)}${who}`, body: singleLine(item.topic || item.text) };
  }
  if (item.kind === 'Blocked') {
    return { title: `Blocked: ${singleLine(item.agent || 'ticket', 48)}`, body: singleLine(item.text) };
  }
  if (item.kind === 'Approval') {
    return { title: 'Approval needed', body: singleLine(item.text) };
  }
  return { title: `Question from ${singleLine(item.agent || 'agent', 48)}`, body: singleLine(item.text) };
}

function formatBatch(items) {
  const names = [...new Set(items.map(it => it.sender || it.agent || it.kind))].slice(0, 3).map(n => singleLine(n, 24));
  const extra = items.length > names.length ? ', …' : '';
  return {
    title: `Fleet: ${items.length} new items need you`,
    body: `${items.length} new items (${names.join(', ')}${extra})`,
  };
}

function readState(statePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (parsed && typeof parsed.initialized === 'boolean' && Array.isArray(parsed.seen)) {
      return { initialized: parsed.initialized, seen: parsed.seen.map(String) };
    }
  } catch { /* missing or unreadable state starts fresh */ }
  return { initialized: false, seen: [] };
}

function writeState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ initialized: state.initialized, seen: state.seen.slice(-MAX_SEEN) }));
  fs.renameSync(tmp, statePath);
}

async function fetchJson(url, timeoutMs) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export function createNotifier({
  fleetUrl,
  statePath = defaultStatePath(),
  sendToast = msg => sendWindowsToast(msg, { platform, env }),
  env = process.env,
  platform = process.platform,
  log = console.error,
  timeoutMs = 10_000,
}) {
  let failedOnce = false;
  let state = readState(statePath);
  let checking = null;

  const enabled = () => platform === 'win32' && !isNotifyDisabled(env.FLEET_CONTROLLER_NOTIFY);

  async function runCheck() {
    if (!enabled()) return { skipped: true };
    let inboxRes, permRes, ticketRes, handshakeRes, agentsRes;
    try {
      [inboxRes, permRes, ticketRes, handshakeRes, agentsRes] = await Promise.all([
        fetchJson(`${fleetUrl}/agents/human-supervisor/inbox`, timeoutMs),
        fetchJson(`${fleetUrl}/permissions`, timeoutMs),
        fetchJson(`${fleetUrl}/tickets`, timeoutMs),
        fetchJson(`${fleetUrl}/handshakes?limit=200`, timeoutMs),
        fetchJson(`${fleetUrl}/agents`, timeoutMs).catch(() => ({ data: [] })),
      ]);
    } catch {
      return { offline: true };
    }

    const items = needs({
      inbox: Array.isArray(inboxRes?.data) ? inboxRes.data : [],
      inboxSessionId: inboxRes?.session_id || null,
      permissions: Array.isArray(permRes?.data) ? permRes.data : [],
      tickets: Array.isArray(ticketRes?.data) ? ticketRes.data : [],
      handshakes: Array.isArray(handshakeRes?.data) ? handshakeRes.data : [],
      agents: Array.isArray(agentsRes?.data) ? agentsRes.data : [],
    }).filter(it => NOTIFY_KINDS.has(it.kind));

    const seenSet = new Set(state.seen);
    let message = null;

    if (!state.initialized) {
      state = { initialized: true, seen: [...new Set(items.flatMap(keysOf))] };
      writeState(statePath, state);
      if (items.length > 0) {
        message = {
          title: 'Fleet Controller',
          body: items.length === 1 ? '1 item needs you.' : `${items.length} items need you.`,
        };
      }
    } else {
      const fresh = items.filter(it => !keysOf(it).some(k => seenSet.has(k)));
      if (fresh.length === 0) return { notified: false };
      for (const it of fresh) for (const k of keysOf(it)) seenSet.add(k);
      state = { initialized: true, seen: [...seenSet] };
      writeState(statePath, state);
      message = fresh.length === 1 ? formatSingle(fresh[0]) : formatBatch(fresh);
    }

    if (!message) return { notified: false };
    try {
      await sendToast(message);
      failedOnce = false;
      return { notified: true, message };
    } catch (e) {
      if (!failedOnce) {
        failedOnce = true;
        log(`Fleet Controller notification failed: ${e?.message || e}`);
      }
      return { notified: false, error: e };
    }
  }

  return {
    check() {
      if (!checking) checking = runCheck().finally(() => { checking = null; });
      return checking;
    },
  };
}
