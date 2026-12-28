// Made-up data in the exact shapes fleet-api returns, for /controller?sample. Never mixed with live data.
export function sample(now = Date.now()) {
  const at = min => new Date(now - min * 60_000).toISOString();
  const agent = (name, role, model, lane, extra = {}) => ({ agent: name, roles: [{ role, enabled: true }], model, lane, lane_up: true, avatar: null, ...extra });
  const ctx = (name, tokens, idle, min, lane) => ({ agent: name, scope: null, lane, session_id: `sample:${name}`, tokens, limit: 150_000, over: tokens > 150_000, idle, last_at: at(min), last_ticket: null, previous: null });
  const hop = (stage, name, min, state = 'done') => ({ stage, agent: name, state, started: at(min) });
  const msg = (id, sender, recipient, topic, min, state = 'acked', needs = ['review'], extra = {}) => ({ msg_id: id, sender, recipient, topic, created_at: at(min), state, needs, ...extra });
  const mail = (id, min, text) => ({ id, sessionID: 'ses_human-supervisor_inbox_home', time: { created: now - min * 60_000 }, type: 'user', delivery: 'queue', payload: { text } });
  return {
    health: { ok: true, home: 'Sample team' },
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
    context: [
      ctx('opencode-pm', 96_730, true, 4, 'opencode'), ctx('anvil', 71_200, false, 1, 'claude-cli'),
      ctx('wire', 128_400, true, 38, 'claude-cli'), ctx('devops-engineer', 40_482, true, 52, 'claude-cli'),
      ctx('opencode', 112_900, false, 2, 'opencode'), ctx('agy', 58_000, false, 17, 'agy'),
      ctx('po-agent', 22_300, true, 26, 'claude-cli'), ctx('triage', 163_000, true, 95, 'opencode'),
      ctx('forge', 70_500, false, 2, 'opencode'),
    ],
    usage: [['opencode-pm', 1_921_371], ['anvil', 864_000], ['wire', 412_300], ['forge', 238_000], ['devops-engineer', 96_000], ['opencode', 1_274_081], ['agy', 205_411], ['po-agent', 88_200], ['triage', 31_000]]
      .map(([name, fresh]) => ({ agent: name, today: { new: fresh } })),
    drivers: [],
    permissions: [{ id: 'per_1', driver: 'claude', sessionId: 'sample:anvil', title: 'anvil wants to run: npm install' }],
    tickets: [
      { id: 'tkt_sample1', request: 'Keep a clear request when an agent is busy', from: 'human-supervisor', state: 'open', stage: 'test', hops: [hop('route', 'opencode-pm', 64), hop('build', 'anvil', 51), hop('test', 'opencode', 6, 'running')] },
      { id: 'tkt_sample2', request: 'Show tokens used on the Agents page', from: 'human-supervisor', state: 'blocked', stage: 'build', error: 'wire needs a decision: 7 days or 30 days of usage?', hops: [hop('route', 'opencode-pm', 120), hop('build', 'wire', 40, 'failed')] },
      { id: 'tkt_sample3', request: 'Time limits for test runs', from: 'opencode-pm', state: 'done', stage: 'done', hops: [hop('build', 'devops-engineer', 200), hop('test', 'agy', 130), hop('decide', 'po-agent', 88)] },
      { id: 'tkt_sample4', request: 'Retry a lost message once', from: 'human-supervisor', state: 'blocked', stage: 'build', error: 'forge needs a decision: retry at once, or after a minute?', hops: [hop('route', 'opencode-pm', 75), hop('build', 'forge', 45, 'failed')] },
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
