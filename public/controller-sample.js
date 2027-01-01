// Made-up data in the exact shapes fleet-api returns, for /controller?sample. Never mixed with live data.
export function sample(now = Date.now()) {
  const at = min => new Date(now - min * 60_000).toISOString();
  const agent = (name, role, model, lane, extra = {}) => ({ agent: name, roles: [{ role, enabled: true }], model, lane, lane_up: true, avatar: null, ...extra });
  const ctx = (name, tokens, idle, min, lane) => ({ agent: name, scope: null, lane, session_id: `sample:${name}`, tokens, limit: 150_000, over: tokens > 150_000, idle, last_at: at(min), last_ticket: null, previous: null });
  const hop = (stage, name, min, state = 'done', extra = {}) => ({ stage, agent: name, state, started: at(min), ...extra });
  const msg = (id, sender, recipient, topic, min, state = 'acked', needs = ['review'], extra = {}) => ({ msg_id: id, sender, recipient, topic, created_at: at(min), state, needs, ...extra });
  const mail = (id, min, text) => ({ id, sessionID: 'ses_human-supervisor_inbox_home', time: { created: now - min * 60_000 }, type: 'user', delivery: 'queue', payload: { text } });
  return {
    health: {
      ok: true,
      home: 'Sample team',
      hub: { connected: true, error: '', head: 29480 },
      work_log: { queued: 0, spooled: 0, rejected: 0, dropped: 0, last_error: null },
    },
    agents: [
      agent('opencode-pm', 'pm', 'openai/gpt-6.2-sol', 'opencode'),
      agent('anvil', 'be', 'anthropic/claude-opus-5-6', 'claude-cli'),
      agent('wire', 'fe', 'anthropic/claude-sonnet-5-6', 'claude-cli'),
      agent('forge', 'be', 'openai/gpt-6.2-sol', 'opencode'),
      agent('devops-engineer', 'devops', 'anthropic/claude-sonnet-5-6', 'claude-cli'),
      agent('opencode', 'pt', 'openai/gpt-6.2-sol', 'opencode'),
      agent('agy', 'pt', 'antigravity-acp/gemini-4-neon', 'agy'),
      agent('po-agent', 'po', 'anthropic/claude-sonnet-5-6', 'claude-cli'),
      agent('triage', 'triage', 'openai/gpt-6-luna', 'opencode'),
    ],
    workspaces: [
      { name: 'sample-api', exists: true, git: true },
      { name: 'sample-web', exists: true, git: true },
      { name: 'sample-tools', exists: true, git: true },
    ],
    aTeam: ['anvil', 'wire', 'forge', 'devops-engineer', 'opencode', 'agy', 'po-agent'],
    aTeamAvailable: true,
    context: [
      ctx('opencode-pm', null, true, 4, 'opencode'), ctx('anvil', 71_200, false, 1, 'claude-cli'),
      ctx('wire', 128_400, true, 38, 'claude-cli'), ctx('devops-engineer', 40_482, true, 52, 'claude-cli'),
      ctx('opencode', 112_900, false, 2, 'opencode'), ctx('agy', 58_000, false, 17, 'agy'),
      ctx('po-agent', 22_300, true, 26, 'claude-cli'), ctx('triage', 163_000, true, 95, 'opencode'),
      ctx('forge', 70_500, false, 2, 'opencode'),
    ],
    usage: [['opencode-pm', 1_921_371], ['anvil', 864_000], ['wire', 412_300], ['forge', 238_000], ['devops-engineer', 96_000], ['opencode', 1_274_081], ['agy', 205_411], ['po-agent', 88_200], ['triage', 31_000]]
      .map(([name, fresh]) => ({ agent: name, today: { new: fresh } })),
    drivers: [
      { name: 'agy', sessions: [{ id: 'agy:old-devops-err', driver: 'agy', agent: 'agy', title: 'inbox-devops-engineer', state: 'error', createdAt: at(45) }] },
    ],
    launches: [
      { id: 'ln_sample_1', agent: 'triage', state: 'failed', session_id: 'sample:triage', started_at: at(96), ended_at: at(95), error: "turn not accepted as primed (missing): reply must begin with 'PRIME-ID: sample-40c0f023'" },
      { id: 'ln_sample_2', agent: 'devops-engineer', state: 'timeout', session_id: 'agy:old-devops-err', started_at: at(65), ended_at: at(55), error: 'turn stale: no session activity for 600s (session agy:old-devops-err)' },
    ],
    workLog: [],
    workLogErrors: [
      { id: 'no_ack:sample1:po-agent', at: at(14), kind: 'no_ack', agent: 'po-agent', explanation: 'session claude-cli:po-agent is busy' },
    ],
    limits: [
      { provider: 'openai', group: null, window: '5h', used_percent: 84, resets_at: new Date(now + 40 * 60_000).toISOString() },
      { provider: 'antigravity', group: 'Gemini Models', window: '5h', used_percent: 62, resets_at: new Date(now + 110 * 60_000).toISOString() },
      { provider: 'deepseek', group: null, window: 'balance', balance: 7.02, currency: 'USD' },
    ],
    limitsWarnings: [{ provider: 'openai', group: null, window: '5h', used_percent: 84, resets_at: new Date(now + 40 * 60_000).toISOString() }],
    limitsErrors: [{ provider: 'claude', error: 'no limits in the answer', at: at(3) }],
    activeSessions: [
      { id: 'sample:forge', agent: 'forge', state: 'working', driver: 'opencode', location: { directory: 'C:\\work\\sample-api' }, time: { updated: now - 8_000, busy: now - 120_000 } },
      { id: 'sample:forge-2', agent: 'forge', state: 'working', driver: 'opencode', location: { directory: 'C:\\work\\sample-app' }, time: { updated: now - 35_000, busy: now - 180_000 } },
    ],
    queuedCounts: { 'po-agent': 4, forge: 2 },
    liveActivity: {
      forge: { label: 'bash: npm test', at: now - 8_000, cwd: 'C:\\work\\sample-api', kind: 'tool' },
      opencode: { label: 'read: src/server.mjs', at: now - 5_000, cwd: 'C:\\work\\sample-api', kind: 'tool' },
      anvil: { label: 'edit: src/routes.ts', at: now - 6_000, cwd: 'C:\\work\\sample-api', kind: 'tool' },
    },
    liveTrace: {
      forge: [
        { at: now - 8_000, badge: 'tool', text: 'bash: npm test', cwd: 'sample-api' },
        { at: now - 35_000, badge: 'edit', text: 'edit: src/inboxes.mjs', cwd: 'sample-api' },
      ],
      anvil: [
        { at: now - 6_000, badge: 'tool', text: 'edit: src/routes.ts', cwd: 'sample-api' },
      ],
    },
    sessionErrors: {},
    permissions: [{ id: 'per_1', agent: 'anvil', driver: 'claude', sessionId: 'sample:anvil', title: 'anvil wants to run: npm install' }],
    tickets: [
      { id: 'tkt_sample1', workspace: 'sample-api', request: 'Keep a clear request when an agent is busy', from: 'human-supervisor', state: 'open', stage: 'build', hops: [hop('route', 'opencode-pm', 64), hop('build', 'anvil', 51), hop('build', 'fe', 6, 'running', { session_id: 'sample:seat:fe:api', model: 'openai/gpt-6.2-sol' })] },
      { id: 'tkt_sample2', workspace: 'sample-agents', request: 'Show tokens used on the Agents page', from: 'human-supervisor', state: 'blocked', stage: 'build', error: 'wire needs a decision: 7 days or 30 days of usage?', hops: [hop('route', 'opencode-pm', 120), hop('build', 'wire', 40, 'failed')] },
      { id: 'tkt_sample3', workspace: 'sample-tests', request: 'Time limits for test runs', from: 'opencode-pm', state: 'done', stage: 'done', hops: [hop('build', 'devops-engineer', 200), hop('test', 'agy', 130), hop('decide', 'po-agent', 88)] },
      { id: 'tkt_sample4', workspace: 'sample-messaging', request: 'Retry a lost message once', from: 'human-supervisor', state: 'blocked', stage: 'build', error: 'forge needs a decision: retry at once, or after a minute?', hops: [hop('route', 'opencode-pm', 75), hop('build', 'forge', 45, 'failed')] },
      { id: 'tkt_sample5', workspace: 'sample-web', request: 'Build the accessible demo page', from: 'human-supervisor', state: 'open', stage: 'test', hops: [hop('route', 'opencode-pm', 40), hop('test', 'fe', 3, 'running', { session_id: 'sample:seat:fe:web', model: 'openai/gpt-6.2-sol' })] },
      { id: 'tkt_sample_flow', workspace: 'sample-flow', request: 'Review a ticket hand-back in Topology', from: 'claude-code-jay-session', state: 'open', stage: 'build', hops: [hop('plan', 'pm', 28, 'done'), hop('build', 'fe', 18, 'done'), hop('test', 'pt', 12, 'done'), hop('build', 'fe', 3, 'running', { session_id: 'sample:seat:fe:flow', model: 'openai/gpt-6.2-sol' })] },
      { id: 'tkt_sample_problems', workspace: 'sample-flow', request: 'Every kind of completed ticket problem', from: 'claude-code-jay-session', state: 'done', updated: at(2), finished: at(2), hops: [hop('route', 'pm', 50, 'done', { outcome: { value: 'done' }, finished: at(48) }), hop('build', 'fe', 42, 'done', { outcome: { value: 'done' }, finished: at(38) }), hop('test', 'pt', 34, 'done', { outcome: { value: 'FAIL' }, finished: at(32) }), hop('build', 'fe', 29, 'done', { outcome: { value: 'failed' }, finished: at(24) }), hop('test', 'pt', 21, 'done', { outcome: { value: 'BLOCKED' }, finished: at(18) }), hop('decide', 'pm', 17, 'done', { outcome: { value: 'done' }, finished: at(16) }), hop('decide', 'po-agent', 13, 'done', { outcome: { value: 'REJECT' }, finished: at(11) }), hop('decide', 'po-agent', 9, 'done', { outcome: { value: 'ACCEPT' }, finished: at(8) })] },
    ],
    handshakes: [
      msg('m1', 'opencode', 'anvil', 'Test 4 fails on a restart: can you look?', 3, 'sent', ['input']),
      msg('m2', 'opencode', 'po-agent', 'PASS on the test time limits', 27),
      msg('m3', 'triage', 'opencode-pm', 'Which team owns the message store?', 96, 'acked', ['decision']),
      msg('m4', 'po-agent', 'human-supervisor', 'Merge now, or wait for the release note?', 25, 'sent', ['decision'], { item_id: 'msg_sample_m4' }),
    ],
    inboxSessionId: 'ses_human-supervisor_inbox_home',
    inbox: [
      mail('msg_sample_1', 5, 'From: anvil | Ticket: tkt_sample1\nReady to push the branch once you confirm the error text.'),
      mail('msg_sample_2', 12, 'From: fleet-api\nESCALATION send_sample2: wire did not take up a input message after 1 attempts.\n- intended recipient: wire (lane claude-cli)\n- original sender: opencode-pm; topic: Show tokens used on the Agents page'),
      mail('msg_sample_3', 18, 'From: opencode-pm | Ticket: tkt_sample2\nThree options for the Agents usage window:\n1. Keep 7 days as the default and add a 30-day toggle.\n2. Show 30 days on the detail card while keeping 7 days on the main board.\n3. Add a query parameter so both views share one endpoint without breaking existing callers.\n\nEach option fits a 390px phone screen with no extra fleet-api calls.\nReply with 1, 2, or 3 so wire can finish the build.'),
      mail('msg_sample_4', 22, 'Fleet rules (FLEET.md, supplied for you -- do not go looking for the file):\n- Never merge without pt PASS.\n- Quote commands and outputs.\n---\nFrom: opencode | Ticket: tkt_sample1 | Context: test run\nAll unit tests pass on the branch; waiting for your go-ahead to hand to po-agent.'),
      mail('msg_sample_m4', 25, 'From: po-agent | Re: m4\nMerge now, or wait for the release note?\n[fleet-admission:11111111-2222-3333-4444-555555555555]'),
    ],
  };
}

/** Sample-only conversations, newest first to match the session messages route. */
export function sampleConversation(agentId, now = Date.now()) {
  const m = (min, obj) => ({ ...obj, time: { ...(obj.time || {}), created: now - min * 60_000, ...(obj.time?.completed ? { completed: now - (min - 1) * 60_000 } : {}) } });
  if (agentId.startsWith('seat:')) {
    return [
      m(2, { id: `seat_${agentId}_reply`, type: 'assistant', agent: 'ticket-seat', content: [{ type: 'text', text: `Sample ticket conversation for \`${agentId}\`. This seat is read-only.` }] }),
      m(4, { id: `seat_${agentId}_request`, type: 'user', text: 'Please review this ticket hand-off.' }),
    ];
  }
  const convos = {
    anvil: [
      m(2, { id: 'sm_a3', type: 'assistant', agent: 'anvil', model: { id: 'claude-opus-5-6' }, content: [{ type: 'text', text: 'Working on **branch** `fix/handshake-retry`.\n\n- Ran `npm test` — 45 passed\n- Waiting on Jay confirmation for the error copy.' }] }),
      m(3, { id: 'sm_a2', type: 'assistant', agent: 'anvil', model: { id: 'claude-opus-5-6' }, tokens: { input: 4200, output: 310 }, time: { completed: true }, content: [{ type: 'tool', id: 'tc1', name: 'bash', state: { status: 'completed', input: { command: 'npm test' }, content: [{ text: 'pass 45\nfail 0' }], metadata: { exit: 0 } } }, { type: 'text', text: 'All tests pass locally. Ready for review.' }] }),
      m(4, { id: 'sm_a1', type: 'user', text: 'Check `tkt_sample1` status and run the test suite.' }),
    ],
    triage: [
      m(95, { id: 'sm_t2', type: 'idle', outcome: 'failed', error: { type: 'prime.missing', message: "turn not accepted as primed (missing): reply must begin with 'PRIME-ID: ptc-40c0f023'" } }),
      m(96, { id: 'sm_t1', type: 'user', text: 'Classify the two escalated messages from opencode-pm.' }),
    ],
    forge: [
      m(2, { id: 'sm_f2', type: 'assistant', agent: 'forge', model: { id: 'gpt-6.2-sol' }, content: [{ type: 'tool', id: 'tc2', name: 'bash', state: { status: 'running', input: { command: 'npm test' } } }] }),
      m(4, { id: 'sm_f1', type: 'user', text: 'Reproduce the retry race in `tkt_sample4`.' }),
    ],
  };
  return convos[agentId] || [];
}
