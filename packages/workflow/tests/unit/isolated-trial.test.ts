import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaskEvent, TaskSession } from '../../src/index.js';
import { MilestoneTimers } from '../../src/milestone-timing.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;
const policy = { targetMinutes: 15, hardMinutes: 30 };

function stopped() {
  const events: TaskEvent[] = [];
  const session = {
    history: () => events,
    record: (event: TaskEvent) => events.push(event),
  } as unknown as TaskSession;
  const clock = { at: 1, startedAt: 1, target: 900001, deadline: 1800001 };
  session.record({ milestoneTiming: { ...clock, phase: 'submitted' } });
  session.record({ milestoneTiming: { ...clock, phase: 'dispatched', node: 'printing' } });
  return { session, events };
}

test('WFL-16 one explicit trial on a stopped snapshot keeps its clock across duplicate operator delivery', (t) => {
  const { session, events } = stopped();
  const trial = { node: 'printing', evidence: 'operator-evidence', startedAt: Date.now() };
  const start = () => new MilestoneTimers(session, policy, 0, t.signal, trial);
  start();
  const accepted = start().accept(trial.node, false);
  assert.equal(accepted.deadline, trial.startedAt + 1800000);
  assert.equal(events.length, 3);
  assert.equal(
    events[0] && 'milestoneTiming' in events[0] && events[0].milestoneTiming.deadline,
    1800001,
  );
});

test('WFL-16 a repair or a different node cannot revive an expired attempt', async (t) => {
  const { session } = stopped();
  const result = await new MilestoneTimers(session, policy, 0, t.signal).guard(() => assert.fail());
  assert.equal(result.kind, 'failed');
  for (const node of ['printing', 'other'])
    assert.throws(
      () =>
        new MilestoneTimers(session, policy, 0, t.signal, {
          node,
          evidence: 'ref',
          startedAt: Date.now(),
        }),
      /Invalid isolated/,
    );
});
