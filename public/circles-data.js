export const STAGES = ['plan', 'build', 'test', 'accept', 'merged'];
const stage = { route: 'plan', recover: 'plan', review: 'plan', build: 'build', test: 'test', decide: 'accept' };
const escTitle = text => String(text || '').split('\n')[0].replace(/https?:\/\/\S+/g, '').replace(/[.:\s]+$/, '');
const timestamp = value => typeof value === 'number' ? value : Date.parse(value || '') || 0;
const trouble = tries => {
  const out = {};
  for (const item of tries) {
    if (item.stage === 'plan' || item.who === 'pm' || !/FAIL|BLOCK|REJECT|failed/i.test(item.result)) continue;
    const kind = /BLOCK/i.test(item.result) ? 'blocked' : item.failedRun ? 'stopped' : 'sent back';
    out[item.stage] ||= {};
    out[item.stage][kind] = (out[item.stage][kind] || 0) + 1;
  }
  return out;
};
export function flow(ticket) {
  const steps = {}, tries = [];
  for (const hop of ticket.hops || []) {
    const key = stage[hop.stage];
    if (!key) continue;
    const from = timestamp(hop.started), finished = timestamp(hop.finished || hop.ended_at);
    const result = hop.outcome?.value || hop.state || '';
    const failed = /FAIL|BLOCK|REJECT|failed/i.test(result);
    const ms = finished && from ? Math.max(0, finished - from) : null;
    steps[key] = { who: hop.agent || '', from, ms: (steps[key]?.ms || 0) + (ms || 0), state: hop.state === 'running' ? 'live' : failed ? 'bad' : 'done', rounds: (steps[key]?.rounds || 0) + 1 };
    tries.push({ stage: key, who: hop.agent || '', model: hop.model || '', from, ms, result, failedRun: hop.state === 'failed' });
  }
  const last = ticket.hops?.at(-1), now = stage[last?.stage] || 'plan';
  steps[now] ||= { who: '', from: timestamp(ticket.created), ms: 0, rounds: 1, state: 'wait' };
  if (ticket.state === 'open') steps[now].state = last?.state === 'running' ? 'live' : 'wait';
  if (ticket.state === 'blocked') steps[now].state = 'blocked';
  if (ticket.state === 'done') steps.merged = { who: '', state: 'merged', from: timestamp(ticket.finished || ticket.updated || last?.finished) };
  return { id: String(ticket.id || ''), title: escTitle(ticket.request), project: ticket.workspace || 'no project', state: ticket.state, now, steps, tries, trouble: trouble(tries), text: String(ticket.request || ''), why: ticket.state === 'blocked' ? ticket.error || 'no reason recorded' : '', from: timestamp(ticket.created || ticket.created_at || last?.started), finished: timestamp(ticket.finished || ticket.updated || last?.finished), at: timestamp(ticket.finished || ticket.updated || last?.finished || last?.started) };
}
export function flows(tickets, now = Date.now()) {
  return (tickets || []).filter(t => t.state !== 'cancelled' && (t.state !== 'done' || now - timestamp(t.finished || t.updated) < 6 * 3600_000))
    .map(flow).sort((a, b) => ({ blocked: 0, open: 1, done: 2 }[a.state] ?? 3) - ({ blocked: 0, open: 1, done: 2 }[b.state] ?? 3) || b.at - a.at);
}
