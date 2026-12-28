// Made-up data in the exact shapes fleet-api returns, for /controller?sample. Never mixed with live data.
export function sample(now = Date.now()) {
  const at = min => new Date(now - min * 60_000).toISOString();
  const agent = (name, role, model, lane, extra = {}) => ({ agent: name, roles: [{ role, enabled: true }], model, lane, lane_up: true, avatar: null, ...extra });
  const ctx = (name, tokens, idle, min, lane) => ({ agent: name, scope: null, lane, session_id: `sample:${name}`, tokens, limit: 150_000, over: tokens > 150_000, idle, last_at: at(min), last_ticket: null, previous: null });
  const hop = (stage, name, min, state = 'done') => ({ stage, agent: name, state, started: at(min) });
  const msg = (id, sender, recipient, topic, min, state = 'acked', needs = ['review']) => ({ msg_id: id, sender, recipient, topic, created_at: at(min), state, needs });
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
      { id: 'tkt_sample1', request: 'Keep a clear request when an agent is busy', from: 'human-supervisor', state: 'open', stage: 'test', builder: 'anvil', reviewer: 'opencode', hops: [hop('route', 'opencode-pm', 64), hop('build', 'anvil', 51), hop('test', 'opencode', 6, 'running')] },
      { id: 'tkt_sample2', request: 'Show tokens used on the Agents page', from: 'human-supervisor', state: 'blocked', stage: 'build', builder: 'wire', error: 'wire needs a decision: 7 days or 30 days of usage?', hops: [hop('route', 'opencode-pm', 120), hop('build', 'wire', 40, 'failed')] },
      { id: 'tkt_sample3', request: 'Time limits for test runs', from: 'opencode-pm', state: 'done', stage: 'done', hops: [hop('build', 'devops-engineer', 200), hop('test', 'agy', 130), hop('decide', 'po-agent', 88)] },
      { id: 'tkt_sample4', request: 'Retry a lost message once', from: 'human-supervisor', state: 'blocked', stage: 'build', builder: 'forge', error: 'forge needs a decision: retry at once, or after a minute?', hops: [hop('route', 'opencode-pm', 75), hop('build', 'forge', 45, 'failed')] },
    ],
    handshakes: [
      msg('m1', 'opencode', 'anvil', 'Test 4 fails on a restart: can you look?', 3, 'sent', ['input']),
      msg('m2', 'opencode', 'po-agent', 'PASS on the test time limits', 27),
      msg('m3', 'triage', 'opencode-pm', 'Which team owns the message store?', 96, 'acked', ['decision']),
      msg('m4', 'po-agent', 'human-supervisor', 'Merge now, or wait for the release note?', 25, 'sent', ['decision']),
    ],
  };
}
