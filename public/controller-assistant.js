// Multi-agent warm-session assistant chat panel for Fleet Controller.
// Lifted from Helm's conversation view (8284ac6:public/js/view-convo.js); no dependencies, no style= attributes, all agent text escaped.
import * as A from './controller-actions.js';
import { h, load } from './controller-api.js';
import { ask } from './controller-dialog.js';
import { HEALTH, ago, compact, draftFromError } from './controller-map.js';
import { md } from './controller-md.js';

const TOOL_ICON = {
  shell: '›_', bash: '›_', read: '▤', write: '✎', edit: '✎', patch: '✎',
  grep: '⌕', glob: '⌕', list: '☰', webfetch: '⇣', websearch: '⇣', task: '◈', todo: '☑',
};
const OUT_MAX = 4000;
const WIDE_QUERY = '(min-width: 1220px)';
const STORAGE_KEY = 'fleetController.assistant.v1';
const JAY_ASSISTANT_ID = 'cp-commander';
const JAY_ASSISTANT_NAME = "Jay's PA";

const seg = encodeURIComponent;
const clock = at => {
  if (!at) return '';
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
};
const initials = name => (name.split(/[-_. ]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2) || '?').toUpperCase().padEnd(2, name[1]?.toUpperCase() || '');
const pctUsed = s => (s?.tokensKnown === false || s?.tokens === null || s?.tokens === undefined ? null : Math.round((s.tokens / (s.limit || 150_000)) * 100));

function buildAutoRotateReason(prev, limit) {
  if (!prev) return 'Fleet-api rotated to a new session.';
  const lim = limit || 150_000;
  const tok = prev.tokens !== null && prev.tokens !== undefined ? `${compact(prev.tokens)} / ${compact(lim)} tokens` : 'previous context';
  if (prev.tokens !== null && prev.tokens !== undefined && prev.tokens < lim) {
    return `Started a fresh session (${tok} in previous ${prev.session_id}).`;
  }
  return `Fleet-api started a fresh session automatically (${tok} in ${prev.session_id}).`;
}

function renderToolCard(part, msg, openSet, agentId) {
  const st = part.state?.status || 'streaming';
  const input = part.state?.input;
  const out = (part.state?.content || []).map(c => c.text || '').join('\n');
  const exit = part.state?.metadata?.exit;
  const label = st === 'completed' ? (exit ? `exit ${exit}` : 'done') : st === 'error' ? 'failed' : st === 'running' ? 'running' : 'preparing';
  const errText = st === 'error' && part.state?.error
    ? (typeof part.state.error === 'string' ? part.state.error : part.state.error.message || JSON.stringify(part.state.error))
    : '';
  const shown = out.length > OUT_MAX ? `${out.slice(0, OUT_MAX)}\n… ${out.length - OUT_MAX} more characters` : out;
  const k = `${agentId}:${msg.id}:t:${part.id || part.name}`;
  return `<details class="chat-tool st-${h(st)}${exit ? ' warn' : ''}" data-detail-key="${h(k)}"${openSet.has(k) ? ' open' : ''}>
    <summary><span class="chat-ticon" aria-hidden="true">${TOOL_ICON[part.name] || '⚙'}</span><b>${h(part.name || 'tool')}</b><span class="chat-tsum">${h(A.toolSummary(part.name, input))}</span><span class="chat-tstat">${h(label)}</span></summary>
    <div class="chat-tbody">${input ? `<div class="chat-tlabel">Input</div><pre>${h(JSON.stringify(input, null, 2))}</pre>` : ''}${shown ? `<div class="chat-tlabel">Output</div><pre class="chat-tout">${h(shown)}</pre>` : ''}${errText ? `<div class="chat-tlabel">Error</div><pre class="chat-tout bad">${h(errText)}</pre>` : ''}</div>
  </details>`;
}

function renderMessage(msg, chat, agentId) {
  switch (msg.type) {
    case 'user': {
      const files = (msg.files || []).map(f => `<span class="pill neutral mono">${h(String(f.path || f.name || 'file').split(/[\\/]/).pop())}</span>`).join('');
      const waiting = Boolean(chat.waitingMessageIds?.has(msg.id));
      const meta = waiting ? `${clock(msg.time?.created)} · waiting in queue` : clock(msg.time?.created);
      return `<div class="chat-msg user${waiting ? ' waiting' : ''}" data-msg-id="${h(msg.id)}"><div class="chat-bubble">${md(msg.text || '')}${files}</div><div class="chat-mtime">${h(meta)}</div></div>`;
    }
    case 'assistant': {
      const done = Boolean(msg.time?.completed);
      const parts = (msg.content || []).map((p, i) => {
        if (p.type === 'text') return p.text ? `<div class="chat-atext">${md(p.text)}</div>` : '';
        if (p.type === 'reasoning') {
          if (!p.text) return '';
          const k = `${agentId}:${msg.id}:r:${i}`;
          return `<details class="chat-think" data-detail-key="${h(k)}"${chat.openDetails.has(k) ? ' open' : ''}><summary>Thinking</summary><div class="chat-atext">${md(p.text)}</div></details>`;
        }
        if (p.type === 'tool') return renderToolCard(p, msg, chat.openDetails, agentId);
        return '';
      }).join('');
      const lastText = [...(msg.content || [])].reverse().find(p => p.type === 'text')?.text || '';
      const live = !done && chat.liveStream?.messageId === msg.id ? chat.liveStream.text : '';
      const showLive = live && live.length > lastText.length;
      const working = !done && !parts && !showLive && !msg.error;
      const err = msg.error ? `<div class="chat-aerr" role="status">⚠ ${h(msg.error.message || 'Turn failed')}</div>` : '';
      const meta = [msg.agent, msg.model?.id || msg.model].filter(Boolean).join(' · ');
      const tok = msg.tokens ? ` · ${Number(msg.tokens.input || 0).toLocaleString()} in / ${Number(msg.tokens.output || 0).toLocaleString()} out` : '';
      const foot = done ? `<div class="chat-mfoot"><span>${h(meta + tok)}</span><span class="chat-mtime">${h(clock(msg.time?.completed))}</span></div>` : '';
      return `<div class="chat-msg assistant" data-msg-id="${h(msg.id)}">${parts}${showLive ? `<div class="chat-atext live">${md(live)}<span class="chat-caret" aria-hidden="true"></span></div>` : ''}${working ? '<div class="chat-typing" aria-label="Working"><i></i><i></i><i></i></div>' : ''}${err}${foot}</div>`;
    }
    case 'compaction':
      return '<div class="chat-divider"><span>Context compacted</span></div>';
    case 'model-switched':
      return `<div class="chat-divider"><span>Model → ${h(msg.model?.id || msg.model || 'updated')}</span></div>`;
    case 'idle': {
      if (msg.outcome === 'failed' || msg.error) {
        return `<div class="chat-divider bad"><span>✗ Run failed${msg.error?.message ? ` — ${h(msg.error.message)}` : ''}</span></div>`;
      }
      if (msg.outcome === 'interrupted') return '<div class="chat-divider warn"><span>■ Stopped</span></div>';
      return '';
    }
    default:
      return '';
  }
}

/** Inspector transcript: reuse the Assistant's message/tool rendering without exposing reasoning. */
export function renderInspectorMessages(messages, agentId) {
  const chat = { openDetails: new Set(), waitingMessageIds: new Set(), liveStream: null };
  return (messages || []).map(msg => {
    if (msg.type !== 'assistant') return renderMessage(msg, chat, agentId);
    const content = (msg.content || []).filter(part => part.type !== 'reasoning');
    if (content.length) return renderMessage({ ...msg, content }, chat, agentId);
    if (msg.error) return renderMessage({ ...msg, content: [] }, chat, agentId);
    return msg.time?.completed
      ? `<div class="chat-msg assistant" data-msg-id="${h(msg.id)}"><div class="chat-atext">This turn has no visible messages.</div></div>`
      : `<div class="chat-msg assistant" data-msg-id="${h(msg.id)}"><div class="chat-typing" aria-label="Working"><i></i><i></i><i></i></div></div>`;
  }).join('');
}

function applyDataStyles(root) {
  for (const x of root.querySelectorAll('[data-width]')) x.style.width = `${x.dataset.width}%`;
  for (const x of root.querySelectorAll('[data-color]')) x.style.backgroundColor = x.dataset.color;
  for (const x of root.querySelectorAll('[data-picture]')) x.style.backgroundImage = `url("${encodeURI(x.dataset.picture)}")`;
}

export function createAssistant({
  getRoot,
  getHeaderButton,
  getUnreadBadge,
  getShell,
  getStations,
  getRoster = () => (getStations() || []).filter(s => !s.seat),
  getContext = () => [],
  getPermissions = () => [],
  contextReadFailed = () => false,
  onPermissionResolved = () => {},
  isSample = () => false,
  isReadOnly = () => false,
  sampleMessages = () => [],
  loadFn = load,
  sendFn = A.send,
  askFn = ask,
  onToast = () => {},
  onAfterMutate = () => {},
  storage = globalThis.localStorage,
  matchMediaFn = globalThis.matchMedia,
  colorOf = () => '#475569',
  pictureOf = () => false,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  const chats = new Map();
  let isOpen = false;
  let jayAssistantMode = false;
  let tabOrder = [];
  let primaryId = null;
  let secondaryId = null;
  let splitEnabled = true;
  let wideMode = false;
  let focusedPane = 'primary';
  let multiMode = false;
  const multiSelected = new Set();
  let multiDraft = '';
  let multiSending = false;
  const multiBatches = [];
  let pickerAgent = '';
  let pollTimer = null;
  const launchTimers = new Map();
  const launchPollCounts = new Map();
  const resolvedPermissions = new Set();
  let destroyed = false;
  let lastHtml = '';
  let composing = false;
  let renderPendingAfterCompose = false;

  const isWideViewport = () => {
    try { return Boolean(matchMediaFn?.(WIDE_QUERY)?.matches); } catch { return true; }
  };

  function loadPersisted() {
    try {
      const raw = storage?.getItem?.(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Array.isArray(saved.tabOrder)) tabOrder = saved.tabOrder.filter(x => typeof x === 'string');
      if (typeof saved.primaryId === 'string') primaryId = saved.primaryId;
      if (typeof saved.secondaryId === 'string') secondaryId = saved.secondaryId;
      if (typeof saved.splitEnabled === 'boolean') splitEnabled = saved.splitEnabled;
      if (typeof saved.wideMode === 'boolean') wideMode = saved.wideMode;
      if (typeof saved.jayAssistantMode === 'boolean') jayAssistantMode = saved.jayAssistantMode;
      if (saved.drafts && typeof saved.drafts === 'object') {
        for (const [id, text] of Object.entries(saved.drafts)) {
          if (typeof text === 'string' && text) ensureChat(id).draft = text;
        }
      }
      if (saved.isOpen) isOpen = true;
    } catch { /* ignore invalid saved state */ }
  }

  function savePersisted() {
    try {
      const drafts = {};
      for (const [id, c] of chats.entries()) if (c.draft) drafts[id] = c.draft;
      storage?.setItem?.(STORAGE_KEY, JSON.stringify({
        isOpen, tabOrder, primaryId, secondaryId, splitEnabled, wideMode, jayAssistantMode, drafts,
      }));
    } catch { /* ignore storage errors */ }
  }

  function ensureChat(agentId) {
    let c = chats.get(agentId);
    if (!c) {
      c = {
        agentId,
        sessionId: null,
        messages: [],
        loaded: false,
        loading: false,
        loadError: '',
        previousSessions: [],
        expectedNewSessionIds: new Set(),
        autoRotated: null,
        pendingClear: false,
        pendingClearSessionId: null,
        actionError: '',
        actionNotice: '',
        pendingSends: [],
        liveStream: null,
        activeLaunch: null,
        draft: '',
        draftFromError: false,
        delivery: 'queue',
        scrollTop: 0,
        stickToBottom: true,
        openDetails: new Set(),
        waitingMessageIds: new Set(),
        unread: 0,
        lastSyncKey: '',
      };
      chats.set(agentId, c);
    }
    return c;
  }

  const stationOf = id => (getStations() || []).find(s => s.id === id) || null;
  const roster = () => getRoster() || [];
  const contextTime = value => typeof value === 'number' ? value : Date.parse(value || '') || 0;
  function jayAssistantStation(base = stationOf(JAY_ASSISTANT_ID)) {
    if (!base) return null;
    const rows = (getContext() || []).filter(row => row.agent === JAY_ASSISTANT_ID);
    rows.sort((a, b) => Number(Boolean(b.session_id && !b.idle)) - Number(Boolean(a.session_id && !a.idle))
      || contextTime(b.last_at) - contextTime(a.last_at));
    const row = rows[0] || null;
    const lastAt = contextTime(row?.last_at);
    return {
      ...base,
      name: JAY_ASSISTANT_NAME,
      session: row?.session_id || null,
      tokens: row?.tokens ?? null,
      tokensKnown: row?.tokens !== null && row?.tokens !== undefined,
      limit: row?.limit || 150_000,
      lastAt,
      activityAt: lastAt,
      previous: null,
    };
  }
  function syncJayAssistant(stations, reset = false) {
    const base = stations.find(s => s.id === JAY_ASSISTANT_ID) || null;
    const own = jayAssistantStation(base);
    const chat = ensureChat(JAY_ASSISTANT_ID);
    const sessionId = own?.session || null;
    const changed = reset || chat.sessionId !== sessionId
      || (!sessionId && (chat.messages.length || chat.previousSessions.length || chat.pendingSends.length));
    if (changed) {
      chat.sessionId = sessionId;
      chat.messages = [];
      chat.loaded = !sessionId;
      chat.loading = false;
      chat.loadError = '';
      chat.previousSessions = [];
      chat.expectedNewSessionIds.clear();
      chat.autoRotated = null;
      chat.pendingClear = false;
      chat.pendingClearSessionId = null;
      chat.pendingSends = [];
      chat.liveStream = null;
      chat.activeLaunch = null;
      chat.waitingMessageIds.clear();
      chat.lastSyncKey = '';
    }
    if (chat.previousSessions.length) chat.previousSessions = [];
    if (!sessionId) {
      chat.loaded = true;
      chat.loading = false;
      chat.loadError = '';
    }
    return own;
  }
  const visiblePaneIds = () => {
    if (!isOpen || !tabOrder.length) return [];
    const primary = tabOrder.includes(primaryId) ? primaryId : tabOrder[0];
    if (!splitEnabled || !isWideViewport() || tabOrder.length < 2) return [primary];
    const sec = (secondaryId && secondaryId !== primary && tabOrder.includes(secondaryId))
      ? secondaryId
      : tabOrder.find(id => id !== primary) || null;
    return sec ? [primary, sec] : [primary];
  };
  const isPaneVisible = id => isOpen && visiblePaneIds().includes(id);

  function scrollPanelIntoViewIfNarrow() {
    try {
      if (matchMediaFn?.('(max-width: 1060px)')?.matches) {
        getRoot?.()?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      }
    } catch { /* ignore */ }
  }

  function markReadVisible() {
    for (const id of visiblePaneIds()) {
      const c = chats.get(id);
      if (c) c.unread = 0;
    }
  }

  function totalUnread() {
    let n = 0;
    for (const id of tabOrder) n += chats.get(id)?.unread || 0;
    return n;
  }

  function updateHeaderControls() {
    const btn = getHeaderButton?.();
    const badge = getUnreadBadge?.();
    const shell = getShell?.();
    const vis = visiblePaneIds();
    const unread = totalUnread();
    if (btn) {
      btn.setAttribute('aria-expanded', String(isOpen));
      btn.classList.toggle('is-open', isOpen);
    }
    if (badge) {
      badge.hidden = unread === 0;
      badge.textContent = String(unread);
    }
    if (shell) {
      shell.classList.toggle('has-assistant', isOpen);
      shell.classList.toggle('assistant-split', isOpen && vis.length > 1);
      shell.classList.toggle('assistant-wide', isOpen && wideMode);
    }
    const root = getRoot?.();
    if (root) root.hidden = !isOpen;
  }

  async function fetchSessionMessages(agentId, sessionId, { targetPrevious = null } = {}) {
    const chat = ensureChat(agentId);
    if (!sessionId) return;
    if (isSample()) {
      const list = sampleMessages(agentId, sessionId) || [];
      if (targetPrevious) {
        targetPrevious.messages = A.richMessages(list);
        targetPrevious.loaded = true;
        targetPrevious.loading = false;
      } else {
        chat.messages = A.richMessages(list);
        chat.loaded = true;
        chat.loading = false;
        chat.loadError = '';
      }
      render();
      return;
    }

    if (targetPrevious) {
      if (targetPrevious.loading) return;
      targetPrevious.loading = true;
    } else {
      if (chat.loading) return;
      chat.loading = true;
      chat.loadError = '';
    }
    const r = await loadFn(`/api/sessions/${seg(sessionId)}/messages`);
    if (destroyed) return;
    if (targetPrevious) {
      targetPrevious.loading = false;
      if (r.data) {
        targetPrevious.messages = A.richMessages(r.data);
        targetPrevious.loaded = true;
      }
    } else {
      chat.loading = false;
      if (r.error) {
        chat.loadError = r.error;
      } else if (r.data) {
        const nextMsgs = A.richMessages(r.data);
        // Only apply if this response still matches the agent's current session (never leak across sessions/tabs).
        if (!chat.sessionId || chat.sessionId === sessionId) {
          chat.messages = nextMsgs;
          chat.loaded = true;
          reconcilePendingSends(chat);
        }
      }
    }
    render();
  }

  function reconcilePendingSends(chat) {
    const s = stationOf(chat.agentId);
    const working = Boolean(s?.working);
    const lastMsg = chat.messages.at(-1);
    if (!working) chat.waitingMessageIds.clear();
    if (!chat.pendingSends.length) return;
    const userMsgs = chat.messages.filter(m => m.type === 'user');
    chat.pendingSends = chat.pendingSends.filter(p => {
      if (p.status === 'failed' || p.status === 'sending') return true;
      const matched = userMsgs.find(u => {
        if (p.messageId && u.id === p.messageId) return true;
        const created = u.time?.created || 0;
        return u.text.trim() === p.text.trim() && (!created || created >= p.at - 15_000);
      });
      if (!matched) return true;
      if (p.status === 'waiting' && working && lastMsg?.id === matched.id) {
        chat.waitingMessageIds.add(matched.id);
      } else {
        chat.waitingMessageIds.delete(matched.id);
      }
      return false;
    });
  }

  function syncStations(stations, now = Date.now()) {
    let list = stations || [];
    if (jayAssistantMode) {
      const own = syncJayAssistant(list);
      list = list.filter(s => s.id !== JAY_ASSISTANT_ID);
      if (own) list.push(own);
    }
    for (const s of list) {
      const chat = ensureChat(s.id);
      const prevKnownSid = chat.sessionId;
      // 1. Detect live session rotation while panel/page is open.
      if (s.session && prevKnownSid && s.session !== prevKnownSid) {
        const wasManual = chat.expectedNewSessionIds.has(s.session) || chat.pendingClearSessionId === prevKnownSid;
        if (wasManual) chat.expectedNewSessionIds.add(s.session);
        const alreadyArchived = chat.previousSessions.some(p => p.sessionId === prevKnownSid);
        if (!alreadyArchived) {
          chat.previousSessions.push({
            sessionId: prevKnownSid,
            reason: wasManual ? 'Cleared — fresh session started' : buildAutoRotateReason({ session_id: prevKnownSid, tokens: s.previous?.tokens }, s.limit),
            at: now,
            messages: chat.messages,
            loaded: chat.loaded,
            loading: false,
          });
        }
        if (wasManual) {
          chat.autoRotated = null;
          chat.actionNotice = 'Cleared — fresh session started. Earlier messages stay readable above.';
        } else {
          chat.autoRotated = {
            from: prevKnownSid,
            to: s.session,
            at: now,
            reason: buildAutoRotateReason({ session_id: prevKnownSid, tokens: s.previous?.tokens }, s.limit),
          };
        }
        chat.pendingClear = false;
        chat.pendingClearSessionId = null;
        chat.sessionId = s.session;
        chat.messages = [];
        chat.waitingMessageIds.clear();
        chat.loaded = false;
        chat.liveStream = null;
      } else if (s.session && !prevKnownSid) {
        chat.sessionId = s.session;
      }

      // 2. Detect if fleet-api reported an older previous session in /agents/context.
      if (s.previous?.session_id && !chat.previousSessions.some(p => p.sessionId === s.previous.session_id)) {
        const prevEntry = {
          sessionId: s.previous.session_id,
          reason: buildAutoRotateReason(s.previous, s.limit),
          at: Date.parse(s.previous.cleared_at) || now,
          messages: [],
          loaded: false,
          loading: false,
        };
        chat.previousSessions.push(prevEntry);
        if (!chat.autoRotated && !chat.expectedNewSessionIds.has(s.session)) {
          chat.autoRotated = {
            from: s.previous.session_id,
            to: s.session,
            at: prevEntry.at,
            reason: prevEntry.reason,
          };
        }
      }

      // 3. Refresh messages when open & session timestamp or working state changed.
      const syncKey = `${chat.sessionId || ''}@${s.activityAt || s.lastAt || 0}@${s.working ? 'w' : 'i'}@${s.state}`;
      if (tabOrder.includes(s.id) && chat.sessionId && syncKey !== chat.lastSyncKey) {
        chat.lastSyncKey = syncKey;
        if (isOpen) fetchSessionMessages(s.id, chat.sessionId);
      }
      if (isOpen && tabOrder.includes(s.id)) {
        for (const prev of chat.previousSessions) {
          if (!prev.loaded && !prev.loading && prev.sessionId) {
            fetchSessionMessages(s.id, prev.sessionId, { targetPrevious: prev });
          }
        }
      }
    }
    if (isOpen) render();
    else updateHeaderControls();
  }

  function ensurePollTimer() {
    const needPoll = isOpen && !isSample() && tabOrder.some(id => {
      const s = stationOf(id);
      const c = chats.get(id);
      return Boolean(s?.working || c?.activeLaunch || c?.pendingSends.some(p => p.status === 'sending' || p.status === 'waiting'));
    });
    if (needPoll && !pollTimer) {
      pollTimer = setIntervalFn(() => {
        if (destroyed || !isOpen) return;
        for (const id of visiblePaneIds()) {
          const c = chats.get(id);
          if (c?.sessionId) fetchSessionMessages(id, c.sessionId);
        }
      }, 2500);
    } else if (!needPoll && pollTimer) {
      clearIntervalFn(pollTimer);
      pollTimer = null;
    }
  }

  function followLaunch(agentId, launchId, onDone = null) {
    if (!launchId || isSample()) return;
    const prevTimer = launchTimers.get(launchId);
    if (prevTimer) clearTimeoutFn(prevTimer);
    launchPollCounts.set(launchId, 0);

    const tick = async () => {
      if (destroyed) return;
      const count = (launchPollCounts.get(launchId) || 0) + 1;
      launchPollCounts.set(launchId, count);
      const chat = ensureChat(agentId);
      const r = await loadFn(`/api/launches/${seg(launchId)}`);
      if (destroyed) return;
      const rec = r.body?.data || r.data;
      if (rec) {
        if (rec.session_id && !chat.sessionId) chat.sessionId = rec.session_id;
        if (chat.activeLaunch?.launchId === launchId) {
          chat.activeLaunch = { ...chat.activeLaunch, state: rec.state, error: rec.error || null };
        }
        // Poll partial replies from session messages while turn runs.
        if (chat.sessionId && (count % 2 === 1 || A.FINAL.includes(rec.state))) {
          await fetchSessionMessages(agentId, chat.sessionId);
        }
        if (A.FINAL.includes(rec.state)) {
          launchTimers.delete(launchId);
          launchPollCounts.delete(launchId);
          if (chat.activeLaunch?.launchId === launchId) chat.activeLaunch = null;
          if (rec.state === 'failed' || rec.state === 'timeout' || rec.state === 'aborted') {
            chat.actionError = rec.error || `Turn ${rec.state}`;
          } else {
            chat.actionError = '';
          }
          if (!isPaneVisible(agentId)) chat.unread += 1;
          onDone?.(rec);
          ensurePollTimer();
          render();
          onAfterMutate();
          return;
        }
      }
      if (count >= 400) {
        launchTimers.delete(launchId);
        launchPollCounts.delete(launchId);
        ensurePollTimer();
        return;
      }
      const tid = setTimeoutFn(tick, 1200);
      launchTimers.set(launchId, tid);
    };
    const tid = setTimeoutFn(tick, 600);
    launchTimers.set(launchId, tid);
    ensurePollTimer();
  }

  function openPanel({ focus = true } = {}) {
    jayAssistantMode = false;
    isOpen = true;
    if (!tabOrder.length) {
      const list = roster();
      const first = list[0]?.id;
      if (first) tabOrder = [first];
    }
    if (!primaryId || !tabOrder.includes(primaryId)) primaryId = tabOrder[0] || null;
    markReadVisible();
    savePersisted();
    updateHeaderControls();
    for (const id of visiblePaneIds()) {
      const c = chats.get(id);
      if (c?.sessionId && !c.loaded) fetchSessionMessages(id, c.sessionId);
      for (const prev of c?.previousSessions || []) {
        if (!prev.loaded && !prev.loading && prev.sessionId) fetchSessionMessages(id, prev.sessionId, { targetPrevious: prev });
      }
    }
    ensurePollTimer();
    render();
    scrollPanelIntoViewIfNarrow();
    if (focus && primaryId) {
      const root = getRoot?.();
      const ta = root?.querySelector?.(`.chat-pane[data-chat-agent="${CSS.escape(primaryId)}"] textarea`);
      ta?.focus?.();
    }
  }

  function openJayAssistant() {
    jayAssistantMode = true;
    isOpen = true;
    const list = roster();
    const own = syncJayAssistant(list, true);
    const chat = ensureChat(JAY_ASSISTANT_ID);
    tabOrder = [JAY_ASSISTANT_ID];
    primaryId = JAY_ASSISTANT_ID;
    secondaryId = null;
    splitEnabled = false;
    focusedPane = 'primary';
    multiMode = false;
    markReadVisible();
    savePersisted();
    updateHeaderControls();
    if (chat.sessionId && !chat.loaded) fetchSessionMessages(JAY_ASSISTANT_ID, chat.sessionId);
    ensurePollTimer();
    render();
    scrollPanelIntoViewIfNarrow();
    if (own) {
      const ta = getRoot?.()?.querySelector?.(`.chat-pane[data-chat-agent="${CSS.escape(JAY_ASSISTANT_ID)}"] textarea`);
      ta?.focus?.();
      const len = ta?.value?.length || 0;
      ta?.setSelectionRange?.(len, len);
    }
  }

  function toggleJayAssistant() {
    if (isOpen && jayAssistantMode) return closePanel();
    return openJayAssistant();
  }

  function closePanel() {
    isOpen = false;
    ensurePollTimer();
    savePersisted();
    updateHeaderControls();
  }

  function openAgent(agentId, { fromAction = true, prefillError = true } = {}) {
    if (!agentId) return;
    jayAssistantMode = false;
    const s = stationOf(agentId);
    const chat = ensureChat(agentId);
    if (s?.session && !chat.sessionId) chat.sessionId = s.session;
    const prevPrimary = primaryId;
    if (!tabOrder.includes(agentId)) tabOrder.push(agentId);
    if (secondaryId === agentId && splitEnabled && isWideViewport()) {
      focusedPane = 'secondary';
    } else {
      if (prevPrimary && prevPrimary !== agentId && tabOrder.includes(prevPrimary) && !secondaryId) {
        secondaryId = prevPrimary;
      } else if (prevPrimary && prevPrimary !== agentId && secondaryId === primaryId) {
        secondaryId = prevPrimary;
      }
      primaryId = agentId;
      focusedPane = 'primary';
    }
    if (prefillError && fromAction && !chat.draft) {
      const errDraft = draftFromError(s);
      if (errDraft) {
        chat.draft = errDraft;
        chat.draftFromError = true;
      }
    }
    isOpen = true;
    chat.unread = 0;
    markReadVisible();
    savePersisted();
    updateHeaderControls();
    if (chat.sessionId) fetchSessionMessages(agentId, chat.sessionId);
    for (const prev of chat.previousSessions) {
      if (!prev.loaded && !prev.loading && prev.sessionId) fetchSessionMessages(agentId, prev.sessionId, { targetPrevious: prev });
    }
    ensurePollTimer();
    render();
    scrollPanelIntoViewIfNarrow();
    if (fromAction) {
      const root = getRoot?.();
      const ta = root?.querySelector?.(`.chat-pane[data-chat-agent="${CSS.escape(agentId)}"] textarea`);
      if (ta) {
        ta.focus?.();
        const len = ta.value?.length || 0;
        ta.setSelectionRange?.(len, len);
      }
    }
  }

  function selectTab(agentId) {
    if (!tabOrder.includes(agentId)) return openAgent(agentId, { fromAction: true, prefillError: false });
    if (secondaryId === agentId && splitEnabled && isWideViewport()) {
      focusedPane = 'secondary';
    } else {
      if (primaryId && primaryId !== agentId && tabOrder.includes(primaryId) && !secondaryId) {
        secondaryId = primaryId;
      }
      primaryId = agentId;
      focusedPane = 'primary';
    }
    const chat = ensureChat(agentId);
    chat.unread = 0;
    if (chat.sessionId && !chat.loaded) fetchSessionMessages(agentId, chat.sessionId);
    savePersisted();
    render();
  }

  function togglePinSecondary(agentId) {
    if (!tabOrder.includes(agentId)) return;
    if (agentId === primaryId) {
      if (secondaryId && secondaryId !== primaryId) {
        const oldPrimary = primaryId;
        primaryId = secondaryId;
        secondaryId = oldPrimary;
      }
    } else {
      secondaryId = secondaryId === agentId ? null : agentId;
      if (secondaryId) splitEnabled = true;
    }
    markReadVisible();
    savePersisted();
    render();
  }

  function closeTab(agentId) {
    const idx = tabOrder.indexOf(agentId);
    if (idx === -1) return;
    tabOrder.splice(idx, 1);
    if (primaryId === agentId) {
      primaryId = (secondaryId && tabOrder.includes(secondaryId)) ? secondaryId : (tabOrder[idx] || tabOrder[idx - 1] || null);
      if (secondaryId === primaryId) secondaryId = tabOrder.find(x => x !== primaryId) || null;
    } else if (secondaryId === agentId) {
      secondaryId = tabOrder.find(x => x !== primaryId) || null;
    }
    if (!tabOrder.length) isOpen = false;
    markReadVisible();
    ensurePollTimer();
    savePersisted();
    updateHeaderControls();
    render();
  }

  async function sendToAgent(agentId, rawText, { delivery = null, retryLocalId = null } = {}) {
    const text = String(rawText ?? '').trim();
    if (!text) return { ok: false, error: 'Write a message first.' };
    const chat = ensureChat(agentId);
    const s = stationOf(agentId);
    if (s?.seat) {
      const msg = 'Ticket-seat conversations are read-only.';
      chat.actionError = msg;
      render();
      return { ok: false, error: msg };
    }
    if (isReadOnly() && !isSample()) {
      const msg = 'Read-only prototype: live agents cannot be messaged from here.';
      chat.actionError = msg;
      render();
      onToast(msg);
      return { ok: false, error: msg };
    }
    const useDelivery = delivery || chat.delivery || 'queue';
    const localId = retryLocalId || `send_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    if (retryLocalId) {
      chat.pendingSends = chat.pendingSends.filter(p => p.localId !== retryLocalId);
    }
    const entry = {
      localId,
      text,
      delivery: useDelivery,
      at: Date.now(),
      status: 'sending',
      error: '',
      unsure: false,
      launchId: null,
      messageId: null,
    };
    chat.pendingSends.push(entry);
    if (!retryLocalId && chat.draft.trim() === text) {
      chat.draft = '';
      chat.draftFromError = false;
      savePersisted();
    }
    chat.actionError = '';
    chat.stickToBottom = true;
    render();

    if (isSample()) {
      entry.status = 'sent';
      entry.messageId = entry.localId;
      chat.pendingSends = chat.pendingSends.filter(p => p.localId !== entry.localId);
      chat.messages.push({ id: entry.localId, type: 'user', text, time: { created: entry.at } });
      chat.messages.push({ id: `${entry.localId}_reply`, type: 'assistant', agent: agentId, content: [{ type: 'text', text: 'Sample reply — no message was sent to fleet-api.' }], time: { created: entry.at + 1, completed: entry.at + 1 } });
      chat.loaded = true;
      chat.actionNotice = 'Sample message simulated; nothing was sent or read from fleet-api.';
      render();
      return { ok: true, sample: true };
    }

    const r = await sendFn(A.message(agentId, text, { now: useDelivery === 'steer' }));
    if (destroyed) return r;
    if (!r.ok) {
      entry.status = 'failed';
      entry.error = r.error || 'Failed to send message';
      entry.unsure = Boolean(r.unsure);
      chat.actionError = entry.error;
      render();
      return r;
    }

    const returnedSid = r.body?.session_id || r.body?.data?.session_id || null;
    if (returnedSid && chat.sessionId && returnedSid !== chat.sessionId && !chat.expectedNewSessionIds.has(returnedSid)) {
      chat.previousSessions.push({
        sessionId: chat.sessionId,
        reason: buildAutoRotateReason({ session_id: chat.sessionId, tokens: s?.tokens }, s?.limit),
        at: Date.now(),
        messages: chat.messages,
        loaded: chat.loaded,
        loading: false,
      });
      chat.autoRotated = {
        from: chat.sessionId,
        to: returnedSid,
        at: Date.now(),
        reason: buildAutoRotateReason({ session_id: chat.sessionId, tokens: s?.tokens }, s?.limit),
      };
      chat.sessionId = returnedSid;
      chat.messages = [];
      chat.loaded = false;
    } else if (returnedSid && !chat.sessionId) {
      chat.sessionId = returnedSid;
    }

    const launchId = A.launchOf(r.body);
    entry.launchId = launchId;
    entry.messageId = r.body?.message_id || r.body?.data?.message_id || null;
    const isQueued = Boolean(s?.working && useDelivery !== 'steer') || r.body?.delivery === 'queue';
    entry.status = isQueued && s?.working ? 'waiting' : 'sent';
    if (launchId) {
      chat.activeLaunch = { launchId, at: Date.now(), state: 'running', error: null };
      followLaunch(agentId, launchId);
    } else if (chat.sessionId) {
      fetchSessionMessages(agentId, chat.sessionId);
    }
    ensurePollTimer();
    render();
    onAfterMutate();
    return r;
  }

  async function clearAgent(agentId) {
    const s = stationOf(agentId);
    const chat = ensureChat(agentId);
    if (s?.seat) {
      chat.actionError = 'Ticket-seat conversations are read-only.';
      render();
      return;
    }
    if (isReadOnly() && !isSample()) {
      chat.actionError = 'Read-only prototype: live agents cannot be cleared from here.';
      render();
      return;
    }
    const pct = pctUsed(s);
    const ctxDesc = pct === null ? 'unknown context usage' : `${compact(s?.tokens || 0)} / ${compact(s?.limit || 150_000)} tokens (${pct}%)`;
    const sidLabel = chat.sessionId || s?.session || 'current standing session';
    const busyNote = s?.working ? ` ${agentId} is busy right now, so fleet-api will hold the clear until the current turn ends.` : '';
    const ok = await askFn({
      title: `Clear ${agentId}'s conversation?`,
      text: `This starts a fresh session for ${agentId} (${sidLabel}, ${ctxDesc}). Its reply memory from earlier turns will be lost on the next message, while your transcript stays readable above a "New session" divider.${busyNote}`,
      actions: [{ id: 'clear', label: 'Start fresh session', tone: 'stop' }],
    });
    if (!ok || ok.action !== 'clear') return;
    if (isSample()) {
      onToast('Sample mode: nothing was cleared.');
      return;
    }
    const r = await sendFn(A.clear(agentId));
    if (destroyed) return;
    if (!r.ok) {
      chat.actionError = r.error || 'Could not clear session';
      render();
      return;
    }
    const b = r.body || {};
    chat.actionError = '';
    if (b.cleared) {
      const prevSid = b.previous_session_id || chat.sessionId;
      if (prevSid && !chat.previousSessions.some(p => p.sessionId === prevSid)) {
        chat.previousSessions.push({
          sessionId: prevSid,
          reason: 'Cleared by Jay — fresh session started',
          at: Date.now(),
          messages: chat.messages,
          loaded: chat.loaded,
          loading: false,
        });
      }
      if (b.session_id) chat.expectedNewSessionIds.add(b.session_id);
      chat.sessionId = b.session_id || chat.sessionId;
      chat.messages = [];
      chat.loaded = false;
      chat.autoRotated = null;
      chat.pendingClear = false;
      chat.actionNotice = 'Started fresh session. Earlier messages stay readable above.';
      if (chat.sessionId) fetchSessionMessages(agentId, chat.sessionId);
    } else if (b.pending) {
      chat.pendingClear = true;
      chat.pendingClearSessionId = chat.sessionId;
      chat.actionNotice = b.reason || 'Busy right now — will clear when this turn ends.';
    } else {
      chat.actionNotice = b.reason || 'Session is already fresh.';
    }
    render();
    onAfterMutate();
  }

  function permissionsFor(agentId, chat, station) {
    const sessionId = chat.sessionId || station?.session;
    return (getPermissions() || []).filter(p => {
      if (!p?.id || resolvedPermissions.has(p.id)) return false;
      const permissionSession = p.sessionId || p.session_id;
      if (p.agent) return p.agent === agentId;
      return Boolean(sessionId && permissionSession === sessionId);
    });
  }

  async function replyPermission(agentId, permissionId, allow) {
    const chat = ensureChat(agentId);
    if (isSample()) {
      resolvedPermissions.add(permissionId);
      chat.actionError = '';
      chat.actionNotice = allow ? 'Permission allowed in sample mode; nothing was sent.' : 'Permission denied in sample mode; nothing was sent.';
      onPermissionResolved(permissionId, allow);
      render();
      return { ok: true, sample: true };
    }
    if (isReadOnly()) {
      chat.actionError = 'Read-only mode: permissions cannot be answered here.';
      render();
      return { ok: false, error: chat.actionError };
    }
    const r = await sendFn(A.permit(permissionId, allow));
    if (destroyed) return r;
    if (!r.ok) {
      chat.actionError = r.error || 'Could not answer permission request.';
      render();
      return r;
    }
    resolvedPermissions.add(permissionId);
    chat.actionError = '';
    chat.actionNotice = allow ? 'Permission allowed.' : 'Permission denied.';
    onPermissionResolved(permissionId, allow);
    render();
    onAfterMutate();
    return r;
  }

  async function sendBroadcast() {
    const text = multiDraft.trim();
    const targets = [...multiSelected].filter(id => Boolean(stationOf(id) && !stationOf(id).seat));
    if (targets.length < 2 || !text || multiSending) return;
    if (isReadOnly() && !isSample()) {
      onToast('Read-only prototype: live agents cannot be messaged from here.');
      return;
    }
    multiSending = true;
    const batch = {
      id: `batch_${Date.now()}`,
      text,
      at: Date.now(),
      targets: targets.map(agentId => ({ agentId, status: 'sending', error: '', launchId: null })),
    };
    multiBatches.unshift(batch);
    if (multiBatches.length > 6) multiBatches.length = 6;
    for (const id of targets) {
      if (!tabOrder.includes(id)) tabOrder.push(id);
    }
    savePersisted();
    render();

    await Promise.all(batch.targets.map(async t => {
      const s = stationOf(t.agentId);
      const chat = ensureChat(t.agentId);
      const pending = {
        localId: `${batch.id}_${t.agentId}`,
        text,
        delivery: 'queue',
        at: Date.now(),
        status: 'sending',
        error: '',
        unsure: false,
        launchId: null,
        messageId: null,
      };
      chat.pendingSends.push(pending);
      chat.stickToBottom = true;
      render();

      if (isSample()) {
        t.status = 'failed';
        t.error = 'Sample mode: nothing is sent.';
        pending.status = 'failed';
        pending.error = t.error;
        render();
        return;
      }

      const r = await sendFn(A.message(t.agentId, text));
      if (destroyed) return;
      if (!r.ok) {
        t.status = 'failed';
        t.error = r.error || 'Failed to send';
        pending.status = 'failed';
        pending.error = t.error;
        pending.unsure = Boolean(r.unsure);
        render();
        return;
      }

      const launchId = A.launchOf(r.body);
      const returnedSid = r.body?.session_id || r.body?.data?.session_id || null;
      if (returnedSid && !chat.sessionId) chat.sessionId = returnedSid;
      t.launchId = launchId;
      t.status = s?.working ? 'waiting' : 'sent';
      pending.status = t.status;
      pending.launchId = launchId;
      pending.messageId = r.body?.message_id || r.body?.data?.message_id || null;
      if (launchId) {
        chat.activeLaunch = { launchId, at: Date.now(), state: 'running', error: null };
        followLaunch(t.agentId, launchId, rec => {
          t.status = rec.state === 'done' ? 'replied' : 'failed';
          if (t.status === 'failed') t.error = rec.error || `Turn ${rec.state}`;
          render();
        });
      }
      render();
    }));

    multiSending = false;
    if (batch.targets.some(t => t.status !== 'failed')) multiDraft = '';
    ensurePollTimer();
    render();
    onAfterMutate();
  }

  function ingestEvent(ev) {
    const payload = ev?.data && typeof ev.data === 'object' ? ev.data : ev;
    const type = payload?.type;
    const inner = payload?.data && typeof payload.data === 'object' ? payload.data : {};
    const sid = payload?.sessionID || inner.sessionID || null;
    if (!type || !sid) return;
    let owner = null;
    for (const c of chats.values()) {
      if (c.sessionId === sid) { owner = c; break; }
    }
    if (!owner) {
      const st = (getStations() || []).find(s => s.session === sid);
      if (st) owner = ensureChat(st.id);
    }
    if (!owner) return;

    if (type === 'session.text.delta' || type === 'driver.delta') {
      const mid = inner.assistantMessageID || sid;
      const delta = inner.delta || inner.text || '';
      if (!delta) return;
      if (!owner.liveStream || owner.liveStream.messageId !== mid) owner.liveStream = { messageId: mid, text: '' };
      owner.liveStream.text += delta;
      if (isPaneVisible(owner.agentId)) render();
    } else if (type === 'session.execution.ended' || type === 'session.execution.succeeded' || type === 'session.execution.failed') {
      owner.liveStream = null;
      if (isOpen && tabOrder.includes(owner.agentId) && owner.sessionId) fetchSessionMessages(owner.agentId, owner.sessionId);
    }
  }

  function renderPane(agentId, slot, now, showPin) {
    const s = jayAssistantMode && agentId === JAY_ASSISTANT_ID ? jayAssistantStation() : stationOf(agentId);
    const chat = ensureChat(agentId);
    const name = jayAssistantMode && agentId === JAY_ASSISTANT_ID ? JAY_ASSISTANT_NAME : s?.name || agentId;
    const job = s?.job || '';
    const state = s?.state || 'idle';
    const pct = pctUsed(s);
    const full = pct !== null && pct >= 100;
    const warn = pct !== null && pct >= 80 && !full;
    const barColor = full ? '#ef4444' : warn ? '#f59e0b' : '#6366f1';
    const lastAtText = s?.activityAt || s?.lastAt ? ago(s.activityAt || s.lastAt, now) : 'no activity yet';
    const sidText = chat.sessionId || s?.session || '';
    const sessionReadFailed = Boolean(contextReadFailed(agentId));
    const seatReadOnly = Boolean(s?.seat);
    const permissionCards = (jayAssistantMode && agentId === JAY_ASSISTANT_ID ? [] : permissionsFor(agentId, chat, s)).map(p => `<div class="chat-permission" role="group" aria-label="Permission request">
      <span class="chat-permission-title">${h(p.title || 'An agent is asking to use a tool.')}</span>
      <span class="chat-permission-actions"><button type="button" class="chat-mini-btn" data-reply-permission="${h(p.id)}" data-permission-agent="${h(agentId)}" data-allow="true">Allow</button><button type="button" class="chat-mini-btn danger" data-reply-permission="${h(p.id)}" data-permission-agent="${h(agentId)}" data-allow="false">Deny</button></span>
    </div>`).join('');
    const pic = pictureOf(s?.avatar);
    const avHtml = pic
      ? `<div class="chat-avatar" data-picture="${h(s.avatar)}"></div>`
      : `<div class="chat-avatar" data-color="${colorOf(s?.role)}" aria-hidden="true">${h(initials(name))}</div>`;

    const banners = [];
    if (chat.autoRotated) {
      banners.push(`<div class="chat-banner info" role="status"><span>${h(chat.autoRotated.reason)}</span><button type="button" class="chat-banner-dismiss" data-dismiss-rotate="${h(agentId)}" aria-label="Dismiss new session notice">×</button></div>`);
    }
    if (chat.pendingClear) {
      banners.push('<div class="chat-banner warn" role="status">Clear queued — fresh session starts as soon as this turn ends.</div>');
    }
    if (chat.actionNotice && !chat.pendingClear) {
      banners.push(`<div class="chat-banner ok" role="status"><span>${h(chat.actionNotice)}</span><button type="button" class="chat-banner-dismiss" data-dismiss-notice="${h(agentId)}" aria-label="Dismiss notice">×</button></div>`);
    }
    if (chat.actionError) {
      banners.push(`<div class="chat-banner crit" role="alert"><strong>Send / action error:</strong> ${h(chat.actionError)}</div>`);
    }
    if (s?.issue) {
      banners.push(`<div class="chat-banner crit" role="status"><div class="chat-banner-row"><span><strong>Current error:</strong> ${h(s.issue.text)}</span><button type="button" class="chat-mini-btn" data-draft-err="${h(agentId)}">Load into draft</button></div></div>`);
    }
    if (s?.working) {
      const qNote = s.lane === 'opencode'
        ? `${name} is working right now. Queue waits for this turn; Steer sends into it.`
        : `${name} is busy right now — your message will wait in its queue until this turn finishes.`;
      banners.push(`<div class="chat-banner info" role="status">${h(qNote)}</div>`);
    }
    if (seatReadOnly) banners.push('<div class="chat-banner info" role="status">Ticket-seat conversation · read-only</div>');
    if (sessionReadFailed) banners.push('<div class="chat-banner crit" role="status">The session could not be read.</div>');

    let threadHtml = '';
    for (const prev of chat.previousSessions) {
      if (prev.loading && !prev.messages.length) {
        threadHtml += '<div class="chat-empty-note">Loading earlier session…</div>';
      } else {
        threadHtml += prev.messages.map(m => renderMessage(m, chat, agentId)).join('');
      }
      threadHtml += `<div class="chat-divider session-break"><span>New session — ${h(prev.reason)}</span></div>`;
    }

    if (chat.loading && !chat.messages.length) {
      threadHtml += '<div class="chat-empty-note">Loading conversation…</div>';
    } else if (chat.loadError && !chat.messages.length) {
      threadHtml += `<div class="chat-empty-note bad">The session could not be read: ${h(chat.loadError)} <button type="button" class="chat-mini-btn" data-retry-load="${h(agentId)}">Retry</button></div>`;
    } else if (!chat.messages.length && !chat.pendingSends.length && !chat.liveStream) {
      threadHtml += `<div class="chat-empty-note">${sessionReadFailed ? 'The session could not be read.' : sidText ? 'No messages in this session yet.' : jayAssistantMode && agentId === JAY_ASSISTANT_ID ? "Jay's PA has no standing session in /api/context yet." : 'No session yet.'}</div>`;
    } else {
      threadHtml += chat.messages.map(m => renderMessage(m, chat, agentId)).join('');
    }

    for (const p of chat.pendingSends) {
      const tag = p.status === 'sending' ? 'sending…'
        : p.status === 'waiting' ? 'sent · waiting in queue'
        : p.status === 'sent' ? 'sent · waiting for reply'
        : `failed: ${p.error}`;
      threadHtml += `<div class="chat-msg user ${h(p.status)}" data-local-send="${h(p.localId)}"><div class="chat-bubble">${md(p.text)}</div><div class="chat-mtime">${h(tag)}${p.status === 'failed' ? ` <button type="button" class="chat-mini-btn" data-retry-send="${h(agentId)}" data-local-id="${h(p.localId)}">Retry</button>` : ''}</div></div>`;
    }

    const lastMsg = chat.messages.at(-1);
    const hasInProgress = chat.messages.some(m => m.type === 'assistant' && !m.time?.completed);
    if (chat.liveStream && !hasInProgress) {
      threadHtml += `<div class="chat-msg assistant"><div class="chat-atext live">${md(chat.liveStream.text)}<span class="chat-caret" aria-hidden="true"></span></div></div>`;
    } else if ((s?.working || chat.activeLaunch) && !hasInProgress && (lastMsg?.type === 'user' || chat.pendingSends.some(p => p.status === 'sent' || p.status === 'waiting'))) {
      threadHtml += '<div class="chat-msg assistant"><div class="chat-typing" aria-label="Agent is working"><i></i><i></i><i></i></div></div>';
    }

    const ctxLabel = pct === null ? 'unknown' : `${pct}% (${compact(s.tokens)} / ${compact(s.limit)})`;
    const isFocused = focusedPane === slot;
    const taId = `chat-input-${slot}-${agentId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const canSteer = s?.lane === 'opencode' && s?.working;
    const sendingNow = chat.pendingSends.some(p => p.status === 'sending');

    return `<section class="chat-pane${isFocused ? ' is-focused' : ''}" data-chat-agent="${h(agentId)}" data-slot="${h(slot)}" aria-label="${h(name)} chat">
      <header class="chat-pane-head">
        <div class="chat-pane-top">
          <div class="chat-pane-id">${avHtml}<div class="chat-pane-titles"><div class="chat-pane-name-row"><h3>${h(name)}</h3>${job ? `<span class="agent-job">${h(job)}</span>` : ''}<span class="pill ${s?.working ? 'info' : state === 'failed' || state === 'down' ? 'crit' : state === 'blocked' ? 'warn' : 'neutral'}">${h(s?.working ? 'Working' : HEALTH[state] || state)}</span></div>
          <div class="chat-session-meta">
            <span class="mono" title="${h(sidText || 'Warm session opens on first message')}">${h(sidText || 'no session yet')}</span>
            <span aria-hidden="true">·</span>
            <span class="${full ? 'crit' : warn ? 'warn' : ''}">Context ${h(ctxLabel)}</span>
            <span aria-hidden="true">·</span>
            <span>Active ${h(lastAtText)}</span>
          </div></div></div>
          <div class="chat-pane-actions">
            ${showPin ? `<button type="button" class="chat-mini-btn" data-pin-pane="${h(agentId)}" title="Toggle this agent in the second side-by-side pane">${slot === 'secondary' ? 'Pinned right' : 'Pin right'}</button>` : ''}
            ${seatReadOnly ? '' : `<button type="button" class="chat-mini-btn danger" data-clear-agent="${h(agentId)}" title="Start a fresh session for ${h(name)} (asks first)">Clear</button>`}
          </div>
        </div>
        <div class="chat-ctx-bar">${pct === null ? '<div class="bar-track unknown"><div class="bar-cap"></div></div>' : `<div class="bar-track"><div class="bar-fill" data-width="${Math.min(pct * 0.88, 100)}" data-color="${barColor}"></div><div class="bar-cap"></div></div>`}</div>
      </header>
      <div class="chat-banners">${banners.join('')}</div>
      ${permissionCards ? `<div class="chat-permissions">${permissionCards}</div>` : ''}
      <div class="chat-transcript" data-scroll-agent="${h(agentId)}" tabindex="0">${threadHtml}</div>
      ${seatReadOnly ? '' : `<form class="chat-composer" data-chat-form="${h(agentId)}">
        ${chat.draftFromError ? '<div class="chat-draft-note"><span>Error loaded as draft — nothing is sent until you press Send</span><button type="button" class="chat-mini-btn" data-clear-draft="' + h(agentId) + '">Clear draft</button></div>' : ''}
        <label class="visually-hidden" for="${h(taId)}">Message ${h(name)}</label>
        <textarea id="${h(taId)}" data-composer-agent="${h(agentId)}" rows="3" placeholder="Message ${h(name)}… (Enter to send, Shift+Enter for new line)">${h(chat.draft)}</textarea>
        <div class="chat-composer-bar">
          <span class="chat-hint">Enter sends · Shift+Enter newline</span>
          <span class="chat-spacer"></span>
          ${canSteer ? `<select data-delivery-agent="${h(agentId)}" aria-label="Delivery mode"><option value="queue"${chat.delivery === 'queue' ? ' selected' : ''}>Queue after turn</option><option value="steer"${chat.delivery === 'steer' ? ' selected' : ''}>Steer into turn</option></select>` : ''}
          <button type="submit" class="key go chat-send-btn" ${sendingNow ? 'disabled' : ''}>${sendingNow ? 'Sending…' : s?.working && chat.delivery !== 'steer' ? 'Send (queue)' : 'Send'}</button>
        </div>
      </form>`}
    </section>`;
  }

  function renderMultiDrawer(stations) {
    if (!multiMode) return '';
    const count = multiSelected.size;
    const ready = count >= 2 && Boolean(multiDraft.trim()) && !multiSending;
    const countText = count === 0
      ? 'Pick 2 or more agents. Each receives a separate copy.'
      : count === 1
        ? '1 agent selected — pick at least 1 more to ask several at once.'
        : `${count} agents selected — sends ${count} separate copies (one per agent; replies arrive in each tab).`;
    const chipsHtml = stations.map(s => {
      const checked = multiSelected.has(s.id);
      const badge = s.working ? 'working' : s.state === 'failed' || s.state === 'down' ? 'failed' : s.state;
      return `<label class="multi-agent-chip${checked ? ' checked' : ''}"><input type="checkbox" data-multi-pick="${h(s.id)}"${checked ? ' checked' : ''}><span>${h(s.name)}</span><span class="multi-st ${h(badge)}">${h(badge)}</span></label>`;
    }).join('');
    const batchesHtml = multiBatches.map(b => `<div class="multi-batch">
      <div class="multi-batch-head"><span>Sent to ${b.targets.length} agents · ${h(clock(b.at))}</span><span class="multi-batch-msg">${h(b.text.slice(0, 80))}${b.text.length > 80 ? '…' : ''}</span></div>
      <div class="multi-batch-list">${b.targets.map(t => `<div class="multi-row">
        <span class="multi-row-name">${h(t.agentId)}</span>
        <span class="pill ${t.status === 'failed' ? 'crit' : t.status === 'replied' ? 'ok' : t.status === 'waiting' ? 'warn' : 'info'}">${h(t.status === 'failed' ? `failed: ${t.error}` : t.status === 'waiting' ? 'waiting (busy)' : t.status)}</span>
        <button type="button" class="chat-mini-btn" data-select-tab="${h(t.agentId)}">Open tab</button>
      </div>`).join('')}</div>
    </div>`).join('');
    return `<section class="multi-drawer" aria-label="Ask several agents at once">
      <div class="multi-head"><strong>Ask several at once</strong>
        <div class="multi-quick">
          <button type="button" class="chat-mini-btn" data-multi-preset="open">Open tabs</button>
          <button type="button" class="chat-mini-btn" data-multi-preset="idle">All idle</button>
          <button type="button" class="chat-mini-btn" data-multi-preset="none">Clear</button>
        </div>
      </div>
      <div class="multi-grid">${chipsHtml || '<span class="sub-note">No agents available.</span>'}</div>
      <div class="multi-compose">
        <label class="visually-hidden" for="multi-compose-text">Message for selected agents</label>
        <textarea id="multi-compose-text" data-multi-text rows="2" placeholder="One message sent as separate copies to each chosen agent…">${h(multiDraft)}</textarea>
        <div class="multi-send-bar">
          <span class="multi-count" role="status">${h(countText)}</span>
          <button type="button" class="key go" data-multi-send ${ready ? '' : 'disabled'}>${multiSending ? 'Sending…' : `Send to ${count} ${count === 1 ? 'agent' : 'agents'}`}</button>
        </div>
      </div>
      ${batchesHtml ? `<div class="multi-batches">${batchesHtml}</div>` : ''}
    </section>`;
  }

  function render({ force = false } = {}) {
    updateHeaderControls();
    const root = getRoot?.();
    if (!root || !isOpen) {
      lastHtml = '';
      return;
    }
    if (composing && !force) {
      renderPendingAfterCompose = true;
      return;
    }

    const stations = roster();
    const now = Date.now();
    // Preserve scroll positions before replacing HTML; drafts stay synced via input listeners.
    for (const sc of root.querySelectorAll('.chat-transcript[data-scroll-agent]')) {
      const c = chats.get(sc.dataset.scrollAgent);
      if (c) {
        c.scrollTop = sc.scrollTop;
        c.stickToBottom = (sc.scrollHeight - sc.scrollTop - sc.clientHeight) < 36;
      }
    }

    const activeEl = globalThis.document?.activeElement;
    const activeSelector = activeEl?.id ? `#${CSS.escape(activeEl.id)}`
      : activeEl?.dataset?.composerAgent ? `textarea[data-composer-agent="${CSS.escape(activeEl.dataset.composerAgent)}"]`
      : activeEl?.dataset?.multiText !== undefined ? 'textarea[data-multi-text]'
      : activeEl?.dataset?.selectTab ? `[data-select-tab="${CSS.escape(activeEl.dataset.selectTab)}"]`
      : null;
    const selStart = activeEl?.selectionStart ?? null;
    const selEnd = activeEl?.selectionEnd ?? null;

    const vis = visiblePaneIds();
    const canSplit = isWideViewport() && tabOrder.length >= 2;
    const tabsHtml = tabOrder.map(id => {
      const s = stationOf(id);
      const c = ensureChat(id);
      const isPrimary = vis[0] === id;
      const isSecondary = vis[1] === id;
      const selected = isPrimary || isSecondary;
      const dotCls = s?.state === 'failed' || s?.state === 'down' ? 'crit' : s?.blocked ? 'warn' : s?.working ? 'info' : 'ok';
      return `<div class="chat-tab-item${selected ? ' is-shown' : ''}${isPrimary ? ' is-primary' : ''}${isSecondary ? ' is-secondary' : ''}" role="presentation">
        <button type="button" class="chat-tab-btn" role="tab" id="chat-tab-${h(id)}" aria-selected="${String(isPrimary)}" data-select-tab="${h(id)}">
          <span class="dot ${dotCls}" aria-hidden="true"></span>
          <span class="chat-tab-name">${h(id)}</span>
          ${s?.working ? '<span class="chat-tab-flag info">busy</span>' : ''}
          ${s?.state === 'failed' || s?.state === 'down' ? '<span class="chat-tab-flag crit" title="Has error">!</span>' : ''}
          ${c.unread > 0 ? `<span class="count-pill chat-unread">${c.unread}</span>` : ''}
          ${isSecondary ? '<span class="chat-tab-flag split">2</span>' : ''}
        </button>
        <button type="button" class="chat-tab-close" data-close-tab="${h(id)}" aria-label="Close ${h(id)} tab">×</button>
      </div>`;
    }).join('');

    const pickerOptions = stations.map(s => `<option value="${h(s.id)}"${s.id === pickerAgent ? ' selected' : ''}>${h(s.name)}${s.job ? ` (${h(s.job)})` : ''} — ${h(s.working ? 'working' : HEALTH[s.state] || s.state)}</option>`).join('');

    const ownStation = jayAssistantMode ? jayAssistantStation(stations.find(s => s.id === JAY_ASSISTANT_ID) || null) : null;
    const panesHtml = jayAssistantMode
      ? ownStation
        ? renderPane(JAY_ASSISTANT_ID, 'primary', now, false)
        : `<div class="jay-pa-unavailable" role="status"><h3>${h(JAY_ASSISTANT_NAME)} is unavailable</h3><p>cp-commander is not listed in /api/agents. No other agent's chat is shown.</p></div>`
      : vis.length
        ? vis.map((id, idx) => renderPane(id, idx === 0 ? 'primary' : 'secondary', now, tabOrder.length >= 2 && isWideViewport())).join('')
        : '<div class="chat-empty-panel"><p>Double-click an agent on the board, press Enter on a selected card, or pick an agent above to open its warm session.</p></div>';

    const nextHtml = `<div class="assistant-shell${jayAssistantMode ? ' jay-pa-mode' : ''}">
      <div class="assistant-topbar">
        <div class="assistant-title-row">
          <h2>${jayAssistantMode ? h(JAY_ASSISTANT_NAME) : 'Assistant'}</h2>
          ${jayAssistantMode ? '' : `<div class="assistant-picker">
            <label class="visually-hidden" for="assistant-agent-pick">Open agent chat</label>
            <select id="assistant-agent-pick" data-agent-picker>
              <option value="">Open agent…</option>
              ${pickerOptions}
            </select>
          </div>`}
        </div>
        <div class="assistant-tools">
          ${jayAssistantMode ? '' : `<button type="button" class="chat-mini-btn${multiMode ? ' active' : ''}" data-toggle-multi aria-pressed="${String(multiMode)}">Ask several${multiSelected.size ? ` (${multiSelected.size})` : ''}</button>
          ${canSplit ? `<button type="button" class="chat-mini-btn${splitEnabled ? ' active' : ''}" data-toggle-split aria-pressed="${String(splitEnabled)}" title="Show two chats side by side on wide screens">${splitEnabled ? 'Side by side' : 'Single pane'}</button>` : ''}
          <button type="button" class="chat-mini-btn${wideMode ? ' active' : ''}" data-toggle-wide aria-pressed="${String(wideMode)}" title="Toggle wider panel">${wideMode ? 'Standard' : 'Wider'}</button>`}
          <button type="button" class="chat-mini-btn" data-close-assistant aria-label="Close assistant panel">Close ×</button>
        </div>
      </div>
      ${jayAssistantMode ? '' : `<div class="chat-tablist" role="tablist" aria-label="Open agent chats">${tabsHtml || '<span class="sub-note">No open agent chats</span>'}</div>`}
      ${jayAssistantMode ? '' : renderMultiDrawer(stations)}
      <div class="chat-panes${vis.length > 1 ? ' is-split' : ''}">${panesHtml}</div>
    </div>`;

    if (lastHtml === nextHtml && !force) return;
    lastHtml = nextHtml;
    root.innerHTML = nextHtml;

    applyDataStyles(root);

    // Restore per-tab scroll position cleanly.
    for (const sc of root.querySelectorAll('.chat-transcript[data-scroll-agent]')) {
      const c = chats.get(sc.dataset.scrollAgent);
      if (c) sc.scrollTop = c.stickToBottom ? sc.scrollHeight : c.scrollTop;
    }

    if (activeSelector) {
      const target = root.querySelector(activeSelector);
      if (target && target !== globalThis.document?.activeElement) {
        target.focus?.({ preventScroll: true });
        if (selStart !== null && target.setSelectionRange) {
          try { target.setSelectionRange(selStart, selEnd); } catch { /* ignore */ }
        }
      }
    }
  }

  function bindEvents() {
    const root = getRoot?.();
    if (!root) return;

    root.addEventListener('click', e => {
      const el = e.target;
      const pane = el.closest?.('.chat-pane[data-slot]');
      if (pane && pane.dataset.slot !== focusedPane) {
        focusedPane = pane.dataset.slot;
        const c = chats.get(pane.dataset.chatAgent);
        if (c) c.unread = 0;
        updateHeaderControls();
      }
      if (el.closest?.('[data-close-assistant]')) return closePanel();
      if (el.closest?.('[data-toggle-multi]')) { multiMode = !multiMode; return render(); }
      if (el.closest?.('[data-toggle-split]')) { splitEnabled = !splitEnabled; markReadVisible(); savePersisted(); return render(); }
      if (el.closest?.('[data-toggle-wide]')) { wideMode = !wideMode; savePersisted(); return render(); }

      const selTab = el.closest?.('[data-select-tab]');
      if (selTab) return selectTab(selTab.dataset.selectTab);

      const closeBtn = el.closest?.('[data-close-tab]');
      if (closeBtn) return closeTab(closeBtn.dataset.closeTab);

      const permissionBtn = el.closest?.('[data-reply-permission]');
      if (permissionBtn) return replyPermission(permissionBtn.dataset.permissionAgent, permissionBtn.dataset.replyPermission, permissionBtn.dataset.allow === 'true');

      const pinBtn = el.closest?.('[data-pin-pane]');
      if (pinBtn) return togglePinSecondary(pinBtn.dataset.pinPane);

      const clearBtn = el.closest?.('[data-clear-agent]');
      if (clearBtn) return clearAgent(clearBtn.dataset.clearAgent);

      const draftErrBtn = el.closest?.('[data-draft-err]');
      if (draftErrBtn) {
        const id = draftErrBtn.dataset.draftErr;
        const s = stationOf(id);
        const c = ensureChat(id);
        const txt = draftFromError(s);
        if (txt) { c.draft = txt; c.draftFromError = true; savePersisted(); render(); }
        return;
      }

      const clearDraftBtn = el.closest?.('[data-clear-draft]');
      if (clearDraftBtn) {
        const c = ensureChat(clearDraftBtn.dataset.clearDraft);
        c.draft = '';
        c.draftFromError = false;
        savePersisted();
        return render();
      }

      const dismissRot = el.closest?.('[data-dismiss-rotate]');
      if (dismissRot) { ensureChat(dismissRot.dataset.dismissRotate).autoRotated = null; return render(); }

      const dismissNotice = el.closest?.('[data-dismiss-notice]');
      if (dismissNotice) { ensureChat(dismissNotice.dataset.dismissNotice).actionNotice = ''; return render(); }

      const retryLoad = el.closest?.('[data-retry-load]');
      if (retryLoad) {
        const id = retryLoad.dataset.retryLoad;
        const c = ensureChat(id);
        if (c.sessionId) fetchSessionMessages(id, c.sessionId);
        return;
      }

      const retrySend = el.closest?.('[data-retry-send]');
      if (retrySend) {
        const id = retrySend.dataset.retrySend;
        const localId = retrySend.dataset.localId;
        const c = ensureChat(id);
        const failed = c.pendingSends.find(p => p.localId === localId);
        if (failed) sendToAgent(id, failed.text, { delivery: failed.delivery, retryLocalId: localId });
        return;
      }

      const copyCode = el.closest?.('[data-copy-code]');
      if (copyCode) {
        const code = copyCode.closest('pre')?.querySelector('code')?.textContent || '';
        globalThis.navigator?.clipboard?.writeText?.(code).then(() => {
          copyCode.textContent = 'Copied';
          setTimeoutFn(() => { copyCode.textContent = 'Copy'; }, 1200);
        }).catch(() => {});
        return;
      }

      const preset = el.closest?.('[data-multi-preset]');
      if (preset) {
        const p = preset.dataset.multiPreset;
        if (p === 'none') multiSelected.clear();
        else if (p === 'open') { multiSelected.clear(); for (const id of tabOrder) multiSelected.add(id); }
        else if (p === 'idle') {
          multiSelected.clear();
          for (const s of roster()) if (!s.working && s.state === 'idle') multiSelected.add(s.id);
        }
        return render();
      }

      if (el.closest?.('[data-multi-send]')) return sendBroadcast();
    });

    root.addEventListener('change', e => {
      const el = e.target;
      if (el.matches?.('[data-agent-picker]')) {
        const chosen = el.value;
        pickerAgent = '';
        if (chosen) openAgent(chosen, { fromAction: true, prefillError: true });
        return;
      }
      if (el.matches?.('[data-delivery-agent]')) {
        ensureChat(el.dataset.deliveryAgent).delivery = el.value;
        return;
      }
      if (el.matches?.('[data-multi-pick]')) {
        const id = el.dataset.multiPick;
        if (el.checked) multiSelected.add(id); else multiSelected.delete(id);
        render();
      }
    });

    root.addEventListener('input', e => {
      const el = e.target;
      if (el.matches?.('textarea[data-composer-agent]')) {
        const c = ensureChat(el.dataset.composerAgent);
        c.draft = el.value;
        if (!c.draft) c.draftFromError = false;
        savePersisted();
      } else if (el.matches?.('textarea[data-multi-text]')) {
        multiDraft = el.value;
        const btn = root.querySelector('[data-multi-send]');
        if (btn) btn.disabled = multiSelected.size < 2 || !multiDraft.trim() || multiSending;
      }
    });

    root.addEventListener('scroll', e => {
      const sc = e.target;
      if (!sc.matches?.('.chat-transcript[data-scroll-agent]')) return;
      const c = chats.get(sc.dataset.scrollAgent);
      if (!c) return;
      c.scrollTop = sc.scrollTop;
      c.stickToBottom = (sc.scrollHeight - sc.scrollTop - sc.clientHeight) < 36;
    }, true);

    root.addEventListener('toggle', e => {
      const k = e.target?.dataset?.detailKey;
      if (!k) return;
      const agentId = k.split(':')[0];
      const c = ensureChat(agentId);
      if (e.target.open) c.openDetails.add(k); else c.openDetails.delete(k);
    }, true);

    root.addEventListener('submit', e => {
      const form = e.target?.closest?.('[data-chat-form]');
      if (!form) return;
      e.preventDefault();
      const agentId = form.dataset.chatForm;
      const ta = form.querySelector('textarea[data-composer-agent]');
      const text = ta ? ta.value : ensureChat(agentId).draft;
      sendToAgent(agentId, text);
    });

    root.addEventListener('compositionstart', () => { composing = true; });
    root.addEventListener('compositionend', () => {
      composing = false;
      if (renderPendingAfterCompose) {
        renderPendingAfterCompose = false;
        render({ force: true });
      }
    });

    root.addEventListener('keydown', e => {
      const ta = e.target?.closest?.('textarea[data-composer-agent]');
      if (ta && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (e.isComposing || e.keyCode === 229) return;
        const form = ta.closest('form');
        if (form?.requestSubmit) form.requestSubmit();
        else sendToAgent(ta.dataset.composerAgent, ta.value);
        return;
      }
      const multiTa = e.target?.closest?.('textarea[data-multi-text]');
      if (multiTa && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        sendBroadcast();
        return;
      }
      const tab = e.target?.closest?.('[role="tab"][data-select-tab]');
      if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        const tabs = [...root.querySelectorAll('[role="tab"][data-select-tab]')];
        const i = tabs.indexOf(tab);
        if (i === -1) return;
        e.preventDefault();
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        const nextTab = tabs[next];
        nextTab?.focus();
        if (nextTab?.dataset?.selectTab) selectTab(nextTab.dataset.selectTab);
      }
    });
  }

  function destroy() {
    destroyed = true;
    if (pollTimer) clearIntervalFn(pollTimer);
    pollTimer = null;
    for (const t of launchTimers.values()) clearTimeoutFn(t);
    launchTimers.clear();
  }

  loadPersisted();
  bindEvents();

  return {
    openPanel,
    openJayAssistant,
    closePanel,
    togglePanel: () => (isOpen ? closePanel() : openPanel()),
    toggleJayAssistant,
    openAgent,
    selectTab,
    closeTab,
    togglePinSecondary,
    sendToAgent,
    clearAgent,
    sendBroadcast,
    syncStations,
    ingestEvent,
    render,
    destroy,
    getState: () => ({
      isOpen,
      jayAssistantMode,
      tabOrder: [...tabOrder],
      primaryId,
      secondaryId,
      splitEnabled,
      wideMode,
      multiMode,
      multiSelected: [...multiSelected],
      multiBatches: [...multiBatches],
      visiblePaneIds: visiblePaneIds(),
      chats,
    }),
  };
}
