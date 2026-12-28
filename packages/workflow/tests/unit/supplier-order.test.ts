import { capture, milestone, SupplierTask } from '../fixtures/supplier-task.js';
import { requestActivity as activity } from '../../../architecture/tests/fixtures/request-authority.js';
import { mapping } from '../../../architecture/tests/fixtures/activity.js';
import assert from 'node:assert/strict';
import { ProviderRefusal } from '../../../execution/src/index.js';
import { test } from 'node:test';
import type { Activity, Capture } from '../../../architecture/src/index.js';
import { bindAssignmentSequence, type Plan } from '../../../direction/src/index.js';
import { Workflow, type ActivityOutcome, type WorkflowServices } from '../../src/index.js';
import { ExternalEscalation } from '../fixtures/external-escalation.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

const beforeCorrection = [
  'accepted/implementation',
  'requester/implementation',
  'requester/review',
  'direction:revise',
];

for (const scenario of ['correction', 'linked'] as const) {
  test(`WFL-2: a ${scenario} supplier runs before the paused review resumes`, async () => {
    const task = new SupplierTask(scenario);
    assert.equal((await task.run()).kind, 'merged');
    assert.deepEqual(task.calls, [
      ...beforeCorrection,
      'required/implementation',
      'requester/review',
    ]);
  });
}

test('WFL-2: an explicitly linked completed supplier is reused without redoing work', async () => {
  const task = new SupplierTask('already-complete');
  assert.equal((await task.run()).kind, 'merged');
  assert.deepEqual(task.calls, [...beforeCorrection, 'requester/review']);
});

test('WFL-18: two owners use their full sequence and a Host gate rewinds before the next activity', async () => {
  const task = new SupplierTask('already-complete');
  const workflow = new Workflow(sequenceServices(task, sequenceCapture()));
  const result = await workflow.run(
    { directory: '.', goal: 'Verify complete flows' },
    { progress() {}, answer: async () => 'Use the current published contract' },
    new AbortController().signal,
  );
  assert.equal(result.kind, 'merged');
  assert.deepEqual(task.calls, [
    'owner/documentation',
    'host/recheck',
    'owner/documentation',
    'host/recheck',
    'owner/testing',
    'direction/escalation',
    'direction/answer',
    'owner/testing',
    'supplier/scope',
    'supplier/build',
  ]);
});

for (const directorAsks of [false, true]) {
  test(`WFL-6: a ${directorAsks ? 'retained Director answer' : 'scoped external result'} resumes the activity once`, async () => {
    const task = new SupplierTask('already-complete');
    const captured = {
      ...sequenceCapture(),
      project: { ...capture.project, director: { component: 'direction', activity: 'planning' } },
    };
    const scenario = new ExternalEscalation(
      sequenceServices(task, captured),
      task.calls,
      () => {
        const response = sequencePlan(captured);
        response.plan.milestones[0]!.intent =
          'Review the externally observed result when it arrives';
        return response;
      },
      directorAsks,
    );
    if (!directorAsks) await scenario.assertHeld();
    assert.equal((await scenario.run(scenario.answer)).kind, 'merged');
    assert.deepEqual(task.calls.slice(task.calls.indexOf('direction/escalation')), [
      'direction/escalation',
      'owner/testing',
      'supplier/scope',
      'supplier/build',
    ]);
  });
}

/** Reuse the ordinary verification and delivery fakes around a captured sequence. */
function sequenceServices(task: SupplierTask, captured: Capture): WorkflowServices {
  return {
    ...task,
    execution: {
      ...task.execution,
      admit: async () => ({
        capture: captured,
        goal: 'Verify complete flows',
        record() {},
        finish() {},
        close() {},
      }),
      hostActivity: async (_session, _milestone, name) => sequenceGate(task.calls, name),
    },
    direction: sequenceDirection(task.calls, captured),
    agent: {
      execute: async (_session, { owner }, name) => sequenceActivity(task.calls, owner, name),
    },
  };
}

/** Route the named question through Direction, then keep the original accepted sequence. */
function sequenceDirection(calls: string[], captured: Capture): WorkflowServices['direction'] {
  return {
    plan: async () => sequencePlan(captured),
    revise: async (_session, _plan, feedback) => {
      calls.push(`direction/${feedback.kind}`);
      if (feedback.kind === 'escalation') {
        assert.equal(feedback.activity, 'testing');
        return { kind: 'question', question: feedback.question, evidence: feedback.evidence };
      }
      assert.equal(feedback.kind, 'answer');
      assert.equal(feedback.answer, 'Use the current published contract');
      return sequencePlan(captured);
    },
  };
}

/** Ask Direction only while a necessary decision is missing from the owned activity. */
function sequenceActivity(calls: string[], owner: string, activityID: string): ActivityOutcome {
  calls.push(`${owner}/${activityID}`);
  if (owner === 'owner' && activityID === 'testing' && !calls.includes('direction/answer'))
    return {
      kind: 'escalation',
      question: 'Which contract governs the assertion?',
      reason: 'The fixture assumption was invalidated by the current public behavior',
      criteria: ['owner'],
      evidence: ['observed.log'],
    };
  return { kind: 'completed', evidence: ['Existing documentation already matches the contract'] };
}

/** Fail the first declared Host gate and accept it after the rewind. */
function sequenceGate(calls: string[], name: string): ActivityOutcome {
  const operation = `host/${name}`;
  const repaired = calls.includes(operation);
  calls.push(operation);
  return repaired
    ? { kind: 'completed', evidence: [] }
    : {
        kind: 'repair',
        activity: 'documentation',
        reason: 'Required check failed',
        evidence: ['check.log'],
      };
}

const hostCheckpoint: Activity = {
  ...mapping,
  role: 'designer',
  executor: 'host',
  instructions: 'Verify',
  standards: [],
};

/** Provide distinct model and Host sequences from the captured component specs. */
function sequenceCapture(): Capture {
  return {
    ...capture,
    components: {
      owner: {
        ...capture.components.owner!,
        activityFlow: {
          sequence: ['documentation', 'recheck', 'testing'],
          requested: ['research'],
        },
        activities: {
          documentation: activity,
          testing: activity,
          research: activity,
          recheck: hostCheckpoint,
        },
      },
      supplier: {
        ...capture.components.supplier!,
        activityFlow: { sequence: ['scope', 'build'], requested: [] },
        activities: { scope: activity, build: activity },
      },
    },
  };
}

/** Use the same assignment binding that materializes Director output. */
function sequencePlan(captured: Capture) {
  return {
    kind: 'plan',
    plan: {
      focus: {
        purpose: 'Deliver changes',
        objectives: ['Review the work'],
        constraints: ['Keep accepted work'],
      },
      milestones: ['owner', 'supplier'].map((owner) =>
        bindAssignmentSequence(captured, {
          id: owner,
          owner,
          intent: 'Run every captured activity',
          dependsOn: [],
          criteria: [{ id: owner, description: `Verify ${owner}` }],
        }),
      ),
    },
  };
}

for (const scenario of ['late', 'release-only'] as const) {
  test(`WFL-2: a ${scenario} correction blocks before review is reactivated`, async () => {
    const task = new SupplierTask(scenario);
    const result = await task.run();
    assert.equal(result.kind, 'blocked');
    assert.match(result.reason, /runnable supplier work.*before requester/);
    assert.deepEqual(result.evidence, ['review:missing-correction']);
    assert.deepEqual(task.calls, beforeCorrection);
  });
}

/** Keep the tree fixed and vary only the host's verified evidence presented to review. */
class EvidenceReviewTask extends SupplierTask {
  private readonly original = milestone('original', 'owner', ['implementation'], 'readiness');
  private readonly correction = milestone('evidence', 'owner', ['implementation'], 'readiness');
  readonly plan: Plan = {
    focus: {
      purpose: 'Verify the fixture',
      objectives: ['Fix evidence'],
      constraints: ['Preserve source'],
    },
    milestones: [this.original],
  };
  reviewed = 0;

  /** Select whether the correction can actually supply different evidence. */
  constructor(private readonly changed: boolean) {
    super('correction');
  }

  override readonly execution: WorkflowServices['execution'] = {
    admit: async () => ({ capture, goal: 'Fix evidence', record() {}, finish() {}, close() {} }),
    assemble: async () => ({
      digest: 'unchanged-tree',
      evidence: [],
      ownerEvidenceDigest: this.changed && this.reviewed ? 'complete' : 'incomplete',
    }),
  };

  override readonly direction: WorkflowServices['direction'] = {
    plan: async () => ({ kind: 'plan', plan: this.plan }),
    revise: async () => ({
      kind: 'plan',
      plan: { ...this.plan, milestones: [this.original, this.correction] },
    }),
  };

  override readonly verification: WorkflowServices['verification'] = {
    assess: async (_session, _plan, candidate) => {
      this.reviewed++;
      if (this.reviewed === 1)
        return {
          kind: 'rejected',
          candidate: candidate.digest,
          findings: [
            {
              owner: 'owner',
              criterion: 'readiness',
              evidence: ['record'],
              reason: 'Missing owner exit record',
            },
          ],
        };
      return {
        kind: 'accepted',
        candidate: candidate.digest,
        criteria: ['readiness'],
        evidence: ['record'],
      };
    },
  };
}

test('WFL-2: a rejected tree is reviewed again with genuinely changed host evidence', async () => {
  const task = new EvidenceReviewTask(true);
  assert.equal((await task.run()).kind, 'merged');
  assert.equal(task.reviewed, 2);
});

test('WFL-2: unchanged host evidence does not reopen a rejected tree', async () => {
  const task = new EvidenceReviewTask(false);
  assert.equal((await task.run()).kind, 'failed');
  assert.equal(task.reviewed, 1);
});

for (const failure of [
  new Error('unavailable writer'),
  new ProviderRefusal('provider refused', 'turn', 'transcript'),
])
  test(
    'a failed supplier run exposes ' + failure.name + ' without running Reflection before recovery',
    async (t) => {
      const task = new SupplierTask('linked');
      const events: unknown[] = [];
      const admit = task.execution.admit;
      t.mock.method(task.execution, 'admit', async (...args: Parameters<typeof admit>) => ({
        ...(await admit(...args)),
        history: () => events,
        record: (event: unknown) => events.push(event),
      }));
      t.mock.method(task.agent, 'execute', async () => {
        throw failure;
      });
      Object.assign(task, { reflect: () => assert.fail('interrupted work cannot reflect') });
      assert.equal((await task.run()).kind, 'failed');

      assert.deepEqual(
        events.findLast((e) => e && typeof e === 'object' && 'taskInterruption' in e),
        {
          taskInterruption: {
            kind: 'failed',
            reason: failure.message,
            evidence: [],
            ...(failure instanceof ProviderRefusal
              ? { route: 'provider-refusal', provider: { turn: 'turn', activation: 'transcript' } }
              : { route: 'infrastructure' }),
            assignment: 'accepted',
          },
        },
      );
    },
  );

function retainedRequest(task: SupplierTask) {
  const plan = task.initial;
  const [, caller, provider] = plan.milestones;
  const index = caller!.steps.findIndex((step) => step.activity === 'review');
  const first = caller!.steps.findIndex((step) => step.activity === 'implementation');
  const stage = { ...provider!, id: 'review-prerequisite', catalogPaths: ['catalog.yaml'] };
  const events: import('../../src/services.js').TaskEvent[] = [
    { plan },
    { position: { completed: 1, activities: { requester: index } } },
    {
      activation: {
        milestone: caller!.id,
        owner: caller!.owner,
        index,
        step: 'review',
        outcome: {
          kind: 'supplier',
          owner: provider!.owner,
          milestone: provider!.id,
          reason: 'runner',
          evidence: ['original'],
        },
      },
    },
  ];
  return { stage, events, first, plan };
}

function recoveringSupplier(task: SupplierTask) {
  const { stage, events, first, plan } = retainedRequest(task);
  const admit = task.execution.admit;
  task.execution.admit = async (...args) => ({
    ...(await admit(...args)),
    history: () => events,
    record: (event) => {
      events.push(event);
    },
  });
  let approved = false;
  task.agent.verificationPrerequisite = () =>
    approved ? undefined : { stage, index: first, expected: 'exact' };
  task.agent.approveProtectedChanges = async (_, gate) => {
    assert.deepEqual(gate, stage);
    const cursor = events.findLast((e) => 'position' in e)?.position;
    assert.equal(cursor?.completed, 1);
    assert.equal(cursor.activities.requester, first);
    task.calls.push('review');
    approved = true;
  };
  task.agent.execute = async (_, m, activity) => {
    task.calls.push(m.id + '/' + activity);
    return { kind: 'completed', evidence: [] };
  };
  return { plan, events };
}
test('a retained catalog request rewinds the affected step before approval, keeping the accepted supplier pending', async () => {
  const task = new SupplierTask('linked');
  const { plan, events } = recoveringSupplier(task);
  assert.equal((await task.run()).kind, 'merged');
  assert.deepEqual(task.calls, [
    'review',
    'requester/implementation',
    'requester/review',
    'required/implementation',
  ]);
  assert.deepEqual(
    events.filter((e) => 'plan' in e),
    [{ plan }],
  );
});

test('an interrupted review remains mandatory across restart even if discovery changes', async () => {
  const task = new SupplierTask('linked');
  const { events } = recoveringSupplier(task);
  const approve = task.agent.approveProtectedChanges;
  task.agent.approveProtectedChanges = async () => {
    throw new Error('No approval');
  };
  assert.equal((await task.run()).kind, 'failed');
  assert.deepEqual(task.calls, []);
  assert(events.findLast((e) => 'position' in e)?.verificationReview);
  task.agent.approveProtectedChanges = approve;
  task.agent.verificationPrerequisite = () => undefined;
  assert.equal((await task.run()).kind, 'merged');
  assert.equal(task.calls[0], 'review');
});

for (const dependent of [false, true, 'catalog'] as const)
  test(`finish the dispatched amendment before preparing its sibling (dependent=${dependent})`, async () => {
    const task = new SupplierTask('already-complete');
    const services = amendmentServices(task, dependent);
    services.delivery.contribution = () =>
      assert.fail('Protected-only work allocated engineering services');
    services.agent.approveProtectedChanges = async (_, m) => {
      task.calls.push('approval/' + m.id);
    };
    services.agent.execute = async (_, m) => {
      task.calls.push('activity/' + m.id);
      return { kind: 'completed', evidence: [] };
    };
    services.execution.hostActivity = async () => ({ kind: 'completed', evidence: [] });
    services.reflect = async (_session, _outcome, _signal, node) => {
      if (node) task.calls.push('reflect/' + node);
    };
    const workflow = new Workflow(services);
    const result = await workflow.run(
      { directory: '.', goal: 'Verify complete flows' },
      { progress() {} },
      new AbortController().signal,
    );
    assert.equal(result.kind, 'merged', JSON.stringify(result));
    if (dependent === 'catalog') assert(!task.calls.includes('activity/owner'));
    else assert.deepEqual(task.calls.slice(0, 2), ['approval/owner', 'activity/owner']);
    assert.deepEqual(
      task.calls.filter((v) => !v.startsWith('activity/')),
      ['approval/owner', 'reflect/owner', 'approval/supplier', 'reflect/supplier'],
    );
  });

function amendmentServices(task: SupplierTask, dependent: boolean | 'catalog') {
  const captured = { ...sequenceCapture(), contracts: [...capture.contracts] };
  const services = sequenceServices(task, captured);
  const input = sequencePlan(captured);
  for (const m of input.plan.milestones) {
    const flow = captured.components[m.owner]!.activityFlow!;
    captured.components[m.owner]!.owns = [m.owner];
    if (dependent === 'catalog' && m.owner === 'owner') {
      captured.project = catalogProject(captured.project, m.owner);
      captured.components.owner!.owns = ['owner', '.arc'];
      m.catalogPaths = ['.arc/architecture/project.yaml'];
      continue;
    }
    flow.sequences = {
      amendment: { contractOnly: true, sequence: flow.sequence, purpose: 'Only a contract' },
    };
    m.contribution = 'amendment';
    m.contract = m.owner + '/contract.md';
    captured.contracts.push({
      owner: m.owner,
      file: m.contract,
      id: m.owner,
      stage: 'proposed',
      digest: 'fixture',
    });
  }
  if (dependent) input.plan.milestones[1]!.dependsOn = ['owner'];
  services.direction.plan = async () => input;
  return services;
}

function catalogProject(project: Capture['project'], component: string) {
  return { ...project, architect: { component, activity: 'documentation' } };
}
