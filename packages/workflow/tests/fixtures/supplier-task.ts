import {
  requestActivity as activity,
  requestAuthority,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { root } from '../../../architecture/tests/fixtures/activity.js';
import assert from 'node:assert/strict';
import {
  activities,
  type Milestone,
  type Plan,
  type PlanActivity,
} from '../../../direction/src/index.js';
import { Workflow, type ActivityOutcome, type WorkflowServices } from '../../src/index.js';
export const capture = requestAuthority(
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
export function milestone(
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
export class SupplierTask implements WorkflowServices {
  readonly calls: string[] = [];
  private readonly accepted = milestone('accepted', 'owner', ['implementation']);
  private readonly requester = milestone('requester', 'owner', ['implementation', 'review']);
  private readonly supplier: Milestone;
  readonly initial: Plan;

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
