import test from 'node:test';
import assert from 'node:assert/strict';
import { frame, readLog, span, timeline } from '../public/controller-replay.js';
const at = s => new Date(1_800_000_000_000 + s * 1000).toISOString();
const step = (n, agent, name, a, b, outcome, status = 'done', explanation = null) => [
  { item_id: `t/s${n}`, seq: 1, level: 'step', step_no: n, step: name, agent, status: 'open', at: at(a) },
  ...(b === null ? [] : [{ item_id: `t/s${n}`, seq: 2, level: 'step', step_no: n, step: name, agent, status, outcome, explanation, at: at(b) }]),
];
const mark = (seq, status, s, explanation) => ({ item_id: 't', seq, level: 'ticket', status, at: at(s), explanation });
const events = [mark(1, 'open', 0), ...step(1, 'pm', 'route', 0, 16, 'FE'), ...step(2, 'fe', 'build', 16, 1348), ...step(3, 'pt', 'test', 1348, 1372, 'BLOCKED', 'failed', 'no command'),
  mark(2, 'reassigned', 1437, 'from pt to fe: fix it'), ...step(4, 'fe', 'build', 1437, 2354), ...step(5, 'pt', 'test', 2354, 2400, 'PASS'), ...step(6, 'po', 'decide', 2400, 2418, 'ACCEPT'), mark(3, 'merged', 2900)];

test('steps come out in order whatever order the log is in', () => {
  const { steps } = readLog([...events].reverse());
  assert.deepEqual(steps.map(s => s.agent), ['pm', 'fe', 'pt', 'fe', 'pt', 'po']);
  assert.equal(steps[2].why, 'no command');
});
test('a sent-back ticket goes back, waits first, and carries the note', () => {
  const line = timeline(readLog(events));
  assert.deepEqual(line.agents, ['jay', 'pm', 'fe', 'pt', 'po']);
  const back = line.segs.find(s => s.kind === 'move' && s.a === 'pt' && s.b === 'fe');
  assert.equal(back.back, true);
  assert.equal(back.note, 'fix it');
  assert.equal(line.segs.filter(s => s.back).length, 1, 'handing the fix to pt again is not sending it back');
  assert.equal(line.segs[line.segs.indexOf(back) - 1].kind, 'wait');
  assert.equal(line.ending.text, 'Merged');
  assert.ok(line.length > 8 && line.length < 25, `plays in ${line.length} s`);
});
test('a problem shows as a problem until that agent works again', () => {
  const line = timeline(readLog(events)), wait = line.segs.find(s => s.kind === 'wait');
  assert.equal(frame(line, wait.t0 + 0.1).nodes.pt.state, 'fail');
  const end = frame(line, line.length);
  assert.equal(end.over, true);
  assert.deepEqual([end.nodes.pt, end.nodes.po.state], [{ state: 'pass', turns: 2 }, 'pass']);
});
test('a running ticket ends on the agent working now, and an empty log is not an error', () => {
  const line = timeline(readLog([mark(1, 'open', 0), ...step(1, 'pm', 'route', 0, 10, 'FE'), ...step(2, 'fe', 'build', 10, null)]), Date.parse(at(70)));
  assert.equal(line.ending.text, 'Still running');
  assert.equal(line.segs.at(-1).to - line.segs.at(-1).from, 60_000);
  assert.equal(frame(line, line.length).nodes.fe.state, 'working');
  assert.deepEqual(timeline(readLog([])).segs, []);
  assert.equal(span(1332_000), '22 min 12 s');
});
