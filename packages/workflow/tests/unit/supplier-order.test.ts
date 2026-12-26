import {
  requestActivity as activity,
  requestAuthority,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { mapping, root } from '../../../architecture/tests/fixtures/activity.js';
import assert from 'node:assert/strict';
import { ProviderRefusal } from '../../../execution/src/index.js';
import { test } from 'node:test';
import type { Activity, Capture } from '../../../architecture/src/index.js';
import {
  activities,
  bindAssignmentSequence,
  type Milestone,
  type Plan,
  type PlanActivity,
} from '../../../direction/src/index.js';
import { Workflow, type ActivityOutcome, type WorkflowServices } from '../../src/index.js';
import { ExternalEscalation } from '../fixtures/external-escalation.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

const capture = requestAuthority(
  {
    id: 'owner',
    activityFlow: { sequence: ['implementation', 'review'], requested: [] },
    activities: { implementation: activity, review: activity },
  },
  {},
  {
    extra: {
      [root + 'components/supplier.yaml']: {
        id: 'supplier',
        purpose: 'Supply',
        owns: ['supplier'],
        activityFlow: { sequence: ['implementation'], requested: [] },
        activities: { implementation: activity },
      },
    },
  },
);

type Scenario = 'late' | 'correction' | 'linked' | 'already-complete' | 'release-only';

/** Supply a milestone with the common five-step shape and selected executable work. */
function milestone(
  id: string,
  owner: string,
  steps: readonly PlanActivity[],
  criterion = id,
): Milestone {
  return {
    id,
    owner,
    criteria: [{ id: criterion, description: `Complete ${criterion}` }],
    steps: activities.map((step) => ({
      activity: step,
      ...(steps.includes(step)
        ? { checklist: [{ id: step, criteria: [criterion], expected: `Run ${step}` }] }
        : { checklist: [], inapplicable: 'Outside this scenario' }),
    })),
  };
}

/** Exercise real Workflow cursor and validation with deterministic responses at its boundaries. */
class SupplierTask implements WorkflowServices {
  readonly calls: string[] = [];
  private readonly accepted = milestone('accepted', 'owner', ['implementation']);
  private readonly requester = milestone('requester', 'owner', ['implementation', 'review']);
  private readonly supplier: Milestone;
  private readonly initial: Plan;

  /** Choose where Direction puts the correction or an already planned supplier. */
  constructor(private readonly scenario: Scenario) {
    const linked = scenario === 'linked';
    this.supplier = milestone(
      'required',
      linked ? 'supplier' : 'owner',
      scenario === 'release-only' ? ['release'] : ['implementation'],
      scenario === 'release-only' ? this.requester.id : 'required',
    );
    this.initial = {
      focus: {
        purpose: 'Deliver changes',
        objectives: ['Review the work'],
        constraints: ['Keep accepted work'],
      },
      milestones: [this.accepted, this.requester, ...(linked ? [this.supplier] : [])],
    };
  }

  readonly execution: WorkflowServices['execution'] = {
    admit: async () => ({ capture, goal: 'Fix the fixture', record() {}, finish() {}, close() {} }),
    assemble: async () => ({ digest: 'candidate', evidence: [] }),
  };

  readonly direction: WorkflowServices['direction'] = {
    plan: async () => ({ kind: 'plan', plan: this.initial }),
    revise: async (_session, _plan, feedback) => {
      this.calls.push('direction:revise');
      assert.equal(feedback.kind, 'supplier');
      assert.equal(feedback.requester, this.requester.id);
      if (this.scenario === 'already-complete') return { kind: 'plan', plan: this.initial };
      const pending =
        this.scenario === 'late'
          ? [this.requester, this.supplier]
          : [this.supplier, this.requester];
      return { kind: 'plan', plan: { ...this.initial, milestones: [this.accepted, ...pending] } };
    },
  };

  readonly agent: WorkflowServices['agent'] = {
    execute: async (_session, selected, step) => this.execute(selected.id, step),
  };

  readonly verification: WorkflowServices['verification'] = {
    assess: async (_session, plan, candidate) => ({
      kind: 'accepted',
      candidate: candidate.digest,
      criteria: plan.milestones.flatMap(({ criteria }) => criteria.map(({ id }) => id)),
      evidence: [],
    }),
  };

  readonly delivery: WorkflowServices['delivery'] = {
    integrate: async () => ({ kind: 'merged', commit: 'staging-merge', evidence: [] }),
  };

  /** Run the public task entry point with an isolated observer. */
  run() {
    return new Workflow(this).run(
      { directory: '.', goal: 'Fix the fixture' },
      { progress() {} },
      new AbortController().signal,
    );
  }

  /** Request a correction during review and expose any premature reactivation. */
  private execute(id: string, step: PlanActivity): ActivityOutcome {
    this.calls.push(`${id}/${step}`);
    if (
      id !== this.requester.id ||
      step !== 'review' ||
      this.calls.includes('required/implementation')
    )
      return { kind: 'completed', evidence: [] };
    if (this.calls.includes('direction:revise')) {
      if (this.scenario === 'already-complete') return { kind: 'completed', evidence: [] };
      return { kind: 'blocked', reason: 'Review resumed without the correction', evidence: [] };
    }
    const target: Partial<Record<Scenario, string>> = {
      linked: this.supplier.id,
      'already-complete': this.accepted.id,
    };
    return {
      kind: 'supplier',
      milestone: target[this.scenario] ?? this.requester.id,
      owner: this.supplier.owner,
      reason: 'Review found work required from a steward',
      evidence: ['review:missing-correction'],
    };
  }
}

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
  test('a failed supplier run exposes ' + failure.name + ' before reflection starts', async (t) => {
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
    const reflect = t.mock.fn(async () => events.at(-1));
    Object.assign(task, { reflect });
    assert.equal((await task.run()).kind, 'failed');
    assert.equal(reflect.mock.callCount(), 1);
    assert.deepEqual(await reflect.mock.calls[0]?.result, {
      taskInterruption: {
        kind: 'failed',
        reason: failure.message,
        evidence: [],
        ...(failure instanceof ProviderRefusal
          ? { route: 'provider-refusal', provider: { turn: 'turn', activation: 'transcript' } }
          : { route: 'infrastructure' }),
        assignment: 'accepted',
      },
    });
  });
