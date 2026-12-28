import assert from 'node:assert/strict';
import test from 'node:test';
import * as architecture from '../../../architecture/src/index.js';
import { native, workerMcp } from '../fixtures/worker-mcp.js';
import { inboxIdentity } from '../../src/research.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
test('ARC-13 project clients cannot select individual handlers', () => {
  assert.deepEqual(
    architecture.projectToolBindings.map((tool) => tool.name),
    ['shell', 'data', 'service'],
  );
  assert(!('operationTool' in architecture));
});

test(
  'EX-16 native replies cannot request raw checks or replace a Host verdict',
  native,
  async (t) => {
    const command = 'cat contracts/guide.md';
    const { activation, call, task } = await workerMcp(t, {
      commands: ['cat'],
      verification: [command],
    });
    await call(command);
    const events = task.observations<{ command?: { status: number; command: string } }>();
    const observed = events.findLast((event) => event.command)?.command;
    assert.equal(observed?.status, 0);
    assert.equal(observed.command, command);
    for (const checks of ['Run a test.', [{ id: command, expected: 'fail' }]])
      assert.throws(() => activation.finish({ kind: 'completed', checks }), /authorized Shell/);
    await assert.rejects(call(command + ' --expected fail'), /captured|argument/i);
  },
);

const selection = { component: 'beta', activity: 'maintenance' };
const milestone = { id: 'current' };
test(
  'EX-30 a self-link remains unacknowledged after restart and permits distinct work',
  native,
  async (t) => {
    const { task, activation, activate, call } = await workerMcp(t, { commands: ['arc-supplier'] });
    const request = { owner: 'beta', milestone: 'current', reason: 'Need a contribution' };
    await assert.rejects(call('arc-supplier', request), /current.*continue this activity/i);
    assert(!activation.requestedHandoff);
    const scope = inboxIdentity(task, selection, { milestone, acceptance: [] });
    task.note({ projectRequest: { scope, kind: 'supplier', ...request } });
    const resumed = activate();
    assert(!resumed.requestedHandoff);
    assert.deepEqual(resumed.finish({ kind: 'completed' }), {
      kind: 'completed',
      edits: [],
      checks: [],
    });
    const distinct = { ...request, milestone: 'distinct' };
    await call('arc-supplier', distinct);
    assert.deepEqual(activation.finish({}), { kind: 'supplier', ...distinct });
  },
);

test(
  'EX-30 an unknown escalation criterion permits an amended request under the original acceptance',
  native,
  async (t) => {
    const acceptance = [{ id: 'accepted-check', description: 'Exercise the accepted check' }];
    const { task, activation, activate, call } = await workerMcp(
      t,
      { commands: ['arc-escalate'] },
      acceptance,
    );
    const invalid = {
      reason: 'Existing evidence invalidated the assumption',
      question: 'Which API is authoritative?',
      criteria: ['unrelated'],
    };
    const scope = inboxIdentity(task, selection, { milestone, acceptance });
    task.note({ projectRequest: { scope, kind: 'escalation', ...invalid } });
    assert(!activate().requestedHandoff);
    await assert.rejects(
      call('arc-escalate', invalid),
      /criterion outside the accepted assignment/,
    );
    assert(!activation.requestedHandoff);
    const corrected = { ...invalid, criteria: ['accepted-check'] };
    await call('arc-escalate', corrected);
    assert.deepEqual(activation.finish({}), { kind: 'escalation', ...corrected });
    assert(activate().requestedHandoff);
  },
);
