import { ResearchInbox, callerRevision, inboxIdentity } from '../../src/research.js';
import {
  requestAuthority,
  requestActivity,
} from '../../../architecture/tests/fixtures/request-authority.js';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { type Milestone } from '../../../direction/src/index.js';
import { escalationReplay, steward } from '../../src/index.js';
import { StewardFixture } from '../fixtures/steward.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const steps = ['documentation', 'testing', 'implementation', 'review'];
const milestone: Milestone = {
  id: 'report-delivery',
  owner: 'owner',
  intent: 'Expose aggregated totals',
  dependsOn: [],
  criteria: [{ id: 'sum', description: 'Each row counts exactly once' }],
  steps: steps.map((activity) => ({ activity, checklist: [] })),
};
for (const status of [0, 1]) {
  test('ARC-25 complete self-review precedes formal checks with exit ' + status, async (t) => {
    const { task, trace } = scripted(t, status);
    const agent = new Agent(new Architecture());
    for (const activity of steps) {
      const result = await steward(agent, task, milestone, activity, t.signal);
      if (activity === 'review' && status) {
        assert(
          result.kind === 'repair' && result.activity === 'implementation',
          JSON.stringify(result),
        );
      } else assert.equal(result.kind, 'completed', JSON.stringify({ trace, result }));
    }
    assert.deepEqual(trace, [...steps, 'npm test -- owner']);
  });
}

type Input = { assignment: { replayStatus?: Record<string, unknown> } };

const completed = {
  kind: 'completed',
  summary: 'Reviewed the public totals and its assertions.',
  edits: [],
  checks: [],
};

function scripted(t: import('node:test').TestContext, status: number | ((id: string) => number)) {
  const root = mkdtempSync(join(tmpdir(), 'sequence-'));
  const gate = { after: 'review', commands: ['npm test -- {owner}'] };
  const { task } = new StewardFixture(t, root, [], gate);
  t.after(() => task.close());
  const trace: string[] = [];
  const assignments: Input['assignment'][] = [];
  const activate = async (_: Agent, selection: { activity: string }, data: Input) => {
    assignments.push(data.assignment);
    trace.push(selection.activity);
    return completed;
  };
  t.mock.method(task, 'activate', activate);
  t.mock.method(task, 'check', async (id: string) => {
    trace.push(id);
    return {
      id,
      status: typeof status === 'function' ? status(id) : status,
      command: 'npm',
      args: ['test'],
      cwd: root,
      log: task.store('owner.log', 'totals'),
      durationMs: 0,
    };
  });

  return { task, trace, assignments };
}

function consumerCapture(root: string) {
  const sequence = {
    sequence: steps,
    requested: [],
    verification: { after: 'review', commands: ['npm test -- {owner}'] },
  };
  const activities = {
    documentation: requestActivity,
    testing: requestActivity,
    review: requestActivity,
    implementation: { ...requestActivity, shell: { commands: ['arc-edit'] } },
  };
  const producer = {
    id: 'ledger',
    activityFlow: sequence,
    activities,
    dependencies: { validation: ['other'] },
  };
  const consumer = {
    activityFlow: sequence,
    activities: { ...activities, direct: requestActivity },
    dependencies: { validation: ['ledger'] },
  };
  const authority = requestAuthority(producer, consumer);
  return { ...authority, source: { ...authority.source, root } };
}

for (const failed of [true, false])
  test(
    'ARC-25 validation follows publisher self-review and keeps its assignment, consumer failure ' +
      failed,
    async (t) => {
      const { task, trace } = scripted(t, (id) => Number(failed && id === 'npm test -- other'));
      task.capture = consumerCapture(task.worktree!);
      const node = { ...milestone, owner: 'ledger' };
      const agent = new Agent(new Architecture());
      for (const activity of steps) {
        const result = await steward(agent, task, node, activity, t.signal);
        if (failed && activity === 'review') {
          assert.ok(
            result.kind === 'repair' && result.activity === 'implementation',
            JSON.stringify(result),
          );
          assert.match(result.reason, /Affected consumer other/);
        } else assert.equal(result.kind, 'completed', JSON.stringify(result));
      }
      assert.deepEqual(trace, [...steps, 'npm test -- ledger', 'npm test -- other']);
    },
  );

test('ARC-25 a linked consumer of an earlier contract is verified on the real producer tree', async (t) => {
  const { task, trace } = scripted(t, (id) => Number(id === 'npm test -- other'));
  const capture = consumerCapture(task.worktree!);
  const ledger = { ...capture.components.ledger!, dependencies: { validation: [] } };
  task.capture = { ...capture, components: { ...capture.components, ledger } };
  const contract = { ...milestone, owner: 'ledger', id: 'describe', contribution: 'amendment' };
  const client = { ...milestone, owner: 'other', id: 'reader', dependsOn: [contract.id] };
  const node = { ...milestone, owner: 'ledger', dependsOn: [client.id] };
  task.note({
    plan: {
      focus: { purpose: 'Show totals', objectives: ['Publish'], constraints: [] },
      milestones: [contract, client, node],
    },
  });
  const result = await steward(new Agent(new Architecture()), task, node, 'review', t.signal);
  assert.equal(result.kind, 'repair');
  assert.deepEqual(trace, ['review', 'npm test -- ledger', 'npm test -- other']);
});

test('ARC-25 a failed historical assertion never becomes a candidate Testing command on repair', async (t) => {
  const { task, trace } = scripted(t, 0);
  const command = 'npm test -- owner',
    owner = milestone.owner;
  const scope = { owner, activity: 'testing', expected: 'fail' };
  const log = task.store('historical.log', 'compile failed');
  const check = { id: command, status: 1, diagnostic: 'compiler failure', log };
  const obligation = {
    assignment: milestone.id,
    authority: task.capture.source.revision,
    criteria: ['sum'],
  };
  task.note({ check, scope, obligation });
  const pending = () => task.pendingCheck({ owner, activity: 'testing' });
  assert.equal(pending()?.log, log);
  const regressionReplay = { milestone: milestone.id, owner, command, log, matched: false };
  task.note({ regressionReplay: { ...regressionReplay, milestone: 'unrelated' } });
  assert.equal(pending()?.log, log);
  task.note({ regressionReplay });
  const result = await steward(new Agent(new Architecture()), task, milestone, 'testing', t.signal);
  assert.deepEqual(trace, ['testing']);
  assert.equal(result.kind, 'completed');
});

test('ARC-25 restored Testing sees the deferred baseline and current obligation independently', async (t) => {
  const { task, trace, assignments } = scripted(t, 0);
  const { owner, command, base, regression, log, check, obligation } = failedOverlay(task);
  const run = () => steward(new Agent(new Architecture()), task, milestone, 'testing', t.signal);
  assert.equal((await run()).kind, 'completed');
  const replayStatus = assignments[0]?.replayStatus;
  assert.ok(replayStatus);
  assert.equal(replayStatus.base, base);
  assert.equal(replayStatus.after, 'review');
  assert.equal(replayStatus.failedReplay, log);
  assert.equal(replayStatus.candidateObligation, null);
  assert.deepEqual(replayStatus.predictions, [{ command, regression }]);
  assert.deepEqual(trace, ['testing']);
  const latest = task.store('current.log', 'actual failure');
  task.note({
    scope: { owner, activity: 'testing', expected: 'pass' },
    obligation,
    check: { ...check, log: latest },
  });
  assert.equal(task.pendingCheck({ owner, activity: 'testing' })?.log, latest);
});

function failedOverlay(task: StewardFixture['task']) {
  const { owner, id } = milestone;
  const command = 'npm test -- owner';
  const base = 'b'.repeat(40);
  const regression = { intent: 'sum', assertion: 'missing row', status: 1 };
  const prediction = { milestone: id, owner, base, command, regression };
  const log = task.store('overlay.log', 'compiler rejected fixture');
  const scope = { owner, activity: 'testing', expected: 'fail', regression };
  const obligation = { assignment: id, authority: task.capture.source.revision, criteria: ['sum'] };
  const check = { id: command, status: 1, log };
  task.note({ sequencePrediction: prediction });
  task.note({ sequencePrediction: { ...prediction, milestone: 'other', command: 'foreign' } });
  task.note({ check, scope, obligation });
  task.note({ regressionReplay: { ...prediction, log, matched: false, head: 'a'.repeat(40) } });
  return { owner, command, base, regression, log, check, obligation };
}

test('ARC-25 Direction cannot dismiss another unavailable check or a new baseline attempt', (t) => {
  const { task } = scripted(t, 0);
  const { owner, obligation, check, log } = failedOverlay(task);
  const focus = { purpose: 'Report', objectives: ['Report'], constraints: [] };
  const plan = { focus, milestones: [milestone] };
  const finding = {
    kind: 'escalation',
    requester: milestone.id,
    activity: 'testing',
    reason: 'Stopped',
    question: 'Can I continue?',
    evidence: [log],
  } as const;
  const status = () => escalationReplay(task, plan, finding)?.replayStatus;
  assert.equal(status()?.failedReplay, log);
  assert.equal(escalationReplay(task, plan, { ...finding, requester: 'unknown' }), undefined);
  const scope = { owner, activity: 'testing', expected: 'pass' };
  const unavailable = task.store('outage.log', 'provider offline');
  task.note({ scope, obligation, check: { ...check, status: null, log: unavailable } });
  assert.equal(status()?.unresolvedRefusal, unavailable);
  assert.equal(status()?.retired, undefined);
  const failure = task.store('required.log', 'unexpected result');
  task.note({ scope, obligation, check: { ...check, log: failure } });
  assert.equal(status()?.candidateObligation?.log, failure);
  task.note({ regressionBaseline: { milestone: milestone.id } });
  assert.equal(status(), undefined);
});

function recoveryRequest(task: StewardFixture['task'], receipt: string) {
  const authority = 'c'.repeat(40),
    head = 'a'.repeat(40),
    node = milestone.id;
  const question = 'Who resolves the unavailable baseline?';
  const returnToTesting = {
    authority,
    ordinal: 1,
    log: 'stopped.log',
    question,
    research: 'earlier',
  };
  const trial = { node, startedAt: 2, priorDeadline: 1 };
  const proof = {
    ...trial,
    head,
    taskHead: 'b'.repeat(40),
    receipt,
    execution: task.taskID,
    returnToTesting,
    approval: 'Restore caller',
  };
  const evidence = task.store('isolated-attempt.json', JSON.stringify(proof));
  const probe = testingProbe(returnToTesting, head);
  return { milestoneTiming: { ...trial, phase: 'trial', evidence, probe } };
}

function testingProbe(
  returnToTesting: { question: string; ordinal: number; authority: string; log: string },
  head: string,
) {
  const { question, authority, log, ordinal } = returnToTesting;
  const activation = {
    milestone: milestone.id,
    owner: milestone.owner,
    step: 'testing',
    index: 1,
    outcome: { kind: 'escalation', question },
  };
  return { activation, log, ordinal, deferredReplay: { head, authority } };
}

function savedResearch(task: StewardFixture['task'], receipt: string) {
  const caller = { component: milestone.owner, activity: 'implementation' };
  const data = { milestone: 'revision' };
  const inbox = inboxIdentity(task, caller, data, callerRevision(task, caller));
  const target = { component: milestone.owner, activity: 'research' };
  const request = {
    id: 'earlier',
    inbox,
    requestedBy: caller,
    target,
    question: 'What failed?',
    decision: 'Determine replay route',
  };
  const researchRequest = { ...request, id: 'other', question: 'Where is the fixture?' };
  task.note({ researchRequest: request });
  task.note(recoveryRequest(task, receipt));
  task.note({ researchRequest });
  task.note({
    researchResult: {
      request: researchRequest,
      component: milestone.owner,
      evidence: 'fixture.md',
    },
  });
  return { caller, data };
}

test('EX-45 a later caller does not reopen research retired with an earlier escalation', async (t) => {
  const { task } = scripted(t, 0);
  const receipt = crypto.randomUUID();
  t.mock.getter(task.journal, 'stagingReceipt', () => receipt);
  const { caller, data } = savedResearch(task, receipt);
  const invoked: string[] = [];
  const research = new ResearchInbox(
    task,
    async (selection, input) => {
      invoked.push(selection.activity);
      return input.assignment;
    },
    t.signal,
  );
  const result = (await research.run(caller, data)) as { researchResults: unknown[] };
  assert.deepEqual(invoked, ['implementation']);
  assert.equal(result.researchResults.length, 1);
});
