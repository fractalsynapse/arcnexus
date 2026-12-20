import assert from 'node:assert/strict';
import test from 'node:test';
import {
  requestAuthority,
  requestActivity,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { activities, type Milestone, type Plan } from '../../../direction/src/index.js';
import type { CandidateCheckFailure, VerificationResult } from '../../../verification/src/index.js';
import { candidateRepair } from '../../src/candidate-repair.js';
import { Workflow, type TaskEvent, type WorkflowServices } from '../../src/index.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

const id = 'npm test -- first';
function participant(id: string) {
  const entry = {
    ...requestActivity,
    shell: { commands: ['npm test'] },
    verification: ['npm test -- {owner}'],
  };
  return {
    id,
    purpose: 'Contribute',
    owns: [id],
    activityFlow: { sequence: ['testing', 'implementation'], requested: [] },
    activities: { testing: entry, implementation: entry },
  };
}
const plan: Plan = {
  focus: {
    purpose: 'Deliver both contributions',
    objectives: ['Integrate'],
    constraints: ['Keep scope'],
  },
  milestones: [milestone('first'), milestone('second')],
};

/** Bind each owner to its own criterion and the earliest activity covered by the check. */
function milestone(owner: string): Milestone {
  return {
    id: owner,
    owner,
    criteria: [{ id: owner, description: 'The contribution works' }],
    steps: activities.map((activity) => ({
      activity,
      ...(activity === 'testing' || activity === 'implementation'
        ? { checklist: [{ id: activity, criteria: [owner], expected: 'Correct work' }] }
        : { checklist: [], inapplicable: 'Outside fixture' }),
    })),
  };
}

/** Exercise the actual task cursor while controlling the source of each check result. */
class CandidateRepairScenario {
  readonly calls: string[] = [];
  readonly events: TaskEvent[] = [];
  readonly retainedCheckPositions: number[] = [];
  readonly retainedCheckScopes: string[] = [];
  readonly interrupted = new AbortController();
  readonly capture = requestAuthority(
    participant('first'),
    {},
    { extra: { '.arc/architecture/components/second.yaml': participant('second') } },
  );
  private checks = 0;
  guide?: string;
  failRetainedCheck = false;
  failProvider = false;
  implementationOnlyCorrection = false;
  private evidenceRevision = 0;

  /** Control whether the failure is scoped, and optionally interrupt the exact durable handoff. */
  constructor(
    private readonly scoped: boolean,
    private readonly interruption?: 'observation' | 'rewind' | 'direction-tail' | 'verification',
    public repeat = false,
  ) {}

  private readonly services: WorkflowServices = {
    execution: {
      prepare: async () => {},
      applyGuide: async () => {
        this.calls.push('apply-guide');
      },
      admit: async () => ({
        capture: this.capture,
        goal: plan.focus.purpose,
        history: () => this.events,
        record: (event) => this.record(event),
        finish() {},
        close() {},
      }),
      assemble: async () => ({
        digest: 'candidate',
        evidence: [],
        ownerEvidenceDigest: String(this.evidenceRevision),
      }),
      recheckCompleted: async (_session, milestone, activity) => {
        if (this.guide) this.calls.push('retained');
        this.evidenceRevision++;
        const position = this.events.findLast((event) => 'position' in event)?.position;
        this.retainedCheckPositions.push(position?.completed ?? 0);
        this.retainedCheckScopes.push(`${milestone.id}/${activity}`);
        if (this.interruption === 'direction-tail' && !this.interrupted.signal.aborted) {
          this.interrupted.abort();
          return;
        }
        if (!this.failRetainedCheck || milestone.id !== 'second' || activity !== 'testing') return;
        this.failRetainedCheck = false;
        this.calls.push('second/required-check-failed');
        return {
          kind: 'repair',
          activity: 'testing',
          reason: 'Producer repair changed a required consumer check input',
          evidence: ['consumer-check.log'],
        };
      },
    },
    direction: {
      track: async () => '111',
      plan: async () => ({ kind: 'plan', plan }),
      revise: async (_session, previous, feedback) => this.revise(previous, feedback),
    },
    agent: {
      execute: async (_session, milestone, activity) => {
        this.calls.push(`${milestone.id}/${activity}`);
        return { kind: 'completed', evidence: [] };
      },
    },
    verification: {
      assess: async (_session, _plan, candidate) => {
        if (this.implementationOnlyCorrection)
          assert.equal(candidate.ownerEvidenceDigest, String(this.evidenceRevision));
        return this.check();
      },
    },
    delivery: {
      integrate: async () => {
        this.calls.push('delivery');
        return { kind: 'merged', commit: 'staging', evidence: [] };
      },
    },
  };

  /** Abort after a persisted check result or atomic cursor rewind. */
  private record(event: TaskEvent) {
    this.events.push(event);
    if (
      (this.interruption === 'observation' && 'candidateCheckFailure' in event) ||
      (this.interruption === 'rewind' && 'position' in event && event.repair) ||
      (this.interruption === 'verification' && 'retainedVerification' in event)
    )
      this.interrupted.abort();
  }

  /** Confirm a real escalation retained the check evidence and original scope. */
  private revise(
    previous: Plan | undefined,
    feedback: Parameters<WorkflowServices['direction']['revise']>[2],
  ) {
    assert(!this.scoped);
    assert.deepEqual(previous, plan);
    assert(feedback.kind === 'rejection');
    assert.deepEqual(
      feedback.findings.map(({ criterion }) => criterion),
      ['first', 'second'],
    );
    assert(feedback.findings.every(({ evidence }) => evidence.includes('required.log')));
    this.calls.push('direction');
    const corrections = plan.milestones.map((entry) => this.correction(entry));
    return { kind: 'plan', plan: { ...plan, milestones: [...plan.milestones, ...corrections] } };
  }

  /** Allow Direction to request only Implementation while original Testing remains completed. */
  private correction(entry: Milestone): Milestone {
    const steps = this.implementationOnlyCorrection
      ? entry.steps.map((step) =>
          step.activity === 'testing'
            ? { activity: step.activity, checklist: [], inapplicable: 'Only code changes needed' }
            : step,
        )
      : entry.steps;
    return { ...entry, id: entry.id + '-repair', steps };
  }

  /** Supply a failure before any verdict and keep the same finding identity across retries. */
  private check(): VerificationResult {
    this.calls.push('check');
    if (++this.checks > 1 && !this.repeat) {
      this.calls.push('reviewer');
      return {
        kind: 'accepted',
        candidate: 'candidate',
        criteria: ['first', 'second'],
        evidence: [],
      };
    }
    if (this.failProvider)
      return {
        kind: 'blocked',
        providerFailure: 'test-stack',
        reason: 'Compose startup failed: test network unavailable',
        evidence: ['provider.log'],
      };
    return failedCheck(this.scoped);
  }

  /** Drive the public task run through the same retained history. */
  run(signal = this.interrupted.signal) {
    return new Workflow(this.services).run(
      { directory: '.', goal: plan.focus.purpose, guide: this.guide },
      { progress() {} },
      signal,
    );
  }
}

/** Supply a candidate failure with optional authoritative owner evidence. */
function failedCheck(scoped: boolean): CandidateCheckFailure {
  return {
    kind: 'check-failed',
    identity: 'exact-failure',
    reason: 'Required test command exited 1',
    evidence: ['required.log'],
    checks: [
      {
        id,
        status: 1,
        command: 'npm',
        args: ['test', '--', 'first'],
        cwd: '.',
        durationMs: 0,
        log: 'required.log',
        ...(scoped && {
          selection: { operation: 'format:check', owner: 'first', files: ['first.ts'] },
        }),
      },
    ],
  };
}

const firstPass = [
  'first/testing',
  'first/implementation',
  'second/testing',
  'second/implementation',
  'check',
];

for (const interruption of ['observation', 'rewind'] as const) {
  test(`WFL-12: resume after ${interruption} repairs the earliest checked activity and preserves unaffected work`, async () => {
    const scenario = new CandidateRepairScenario(true, interruption);
    assert.equal((await scenario.run()).kind, 'cancelled');
    assert.deepEqual(scenario.calls, firstPass);
    assert.equal((await scenario.run(new AbortController().signal)).kind, 'merged');
    assert.deepEqual(scenario.calls, [
      ...firstPass,
      'first/testing',
      'first/implementation',
      'check',
      'reviewer',
      'delivery',
    ]);
    const repair = scenario.events.find((event) => 'position' in event && event.repair);
    assert(repair && 'position' in repair && repair.repair);
    assert.deepEqual(repair.repair.evidence, ['required.log']);
  });
}

test('WFL-12: an unscoped check failure routes to Direction without a Reviewer verdict', async () => {
  const scenario = new CandidateRepairScenario(false);
  assert.equal((await scenario.run()).kind, 'merged');
  assert.deepEqual(scenario.calls, [
    ...firstPass,
    'direction',
    'first-repair/testing',
    'first-repair/implementation',
    'second-repair/testing',
    'second-repair/implementation',
    'check',
    'reviewer',
    'delivery',
  ]);
});

test('WFL-12: an unchanged required check failure holds without review or delivery', async () => {
  const scenario = new CandidateRepairScenario(false, undefined, true);
  const outcome = await scenario.run();
  assert(outcome.kind === 'blocked');
  assert.match(outcome.reason, /exited 1/);
  assert.equal(scenario.calls.filter((call) => call === 'direction').length, 1);
  assert.equal(scenario.calls.at(-1), 'check');
  assert(!scenario.calls.includes('reviewer'));
  assert(!scenario.calls.includes('delivery'));
});

test('WFL-12: retrying a held run checks current inputs without dispatching the same repair again', async () => {
  const scenario = new CandidateRepairScenario(false, undefined, true);
  assert.equal((await scenario.run()).kind, 'blocked');
  scenario.repeat = false;
  assert.equal((await scenario.run()).kind, 'merged');
  assert.equal(scenario.calls.filter((call) => call === 'direction').length, 1);
  assert.deepEqual(scenario.calls.slice(-3), ['check', 'reviewer', 'delivery']);
});

test('WFL-12: current downstream checks gate review when a producer repair invalidates them', async () => {
  const scenario = new CandidateRepairScenario(true);
  scenario.failRetainedCheck = true;
  assert.equal((await scenario.run()).kind, 'merged');
  assert.deepEqual(scenario.calls, [
    ...firstPass,
    'first/testing',
    'first/implementation',
    'second/required-check-failed',
    'second/testing',
    'second/implementation',
    'check',
    'reviewer',
    'delivery',
  ]);
});

test('WFL-12: repeated use of a scoped failed check cannot identify one of two same-owner milestones', () => {
  const { capture } = new CandidateRepairScenario(true);
  const first = plan.milestones[0]!;
  const another = { ...first, id: 'another-contribution' };
  assert.equal(
    candidateRepair(capture, { ...plan, milestones: [first, another] }, failedCheck(true)),
    undefined,
  );
});

for (const interruption of [undefined, 'direction-tail'] as const) {
  test(`WFL-12: rechecks retained Testing after Direction repair (${interruption ?? 'uninterrupted'})`, async () => {
    const scenario = new CandidateRepairScenario(false, interruption);
    scenario.failRetainedCheck = true;
    scenario.implementationOnlyCorrection = true;
    const initial = [
      ...firstPass,
      'direction',
      'first-repair/implementation',
      'second-repair/implementation',
    ];
    if (interruption) {
      assert.equal((await scenario.run()).kind, 'cancelled');
      assert.deepEqual(scenario.calls, initial);
    }
    assert.equal((await scenario.run(new AbortController().signal)).kind, 'merged');
    assert.ok(
      scenario.retainedCheckPositions.every((completed) => completed < plan.milestones.length * 2),
    );
    assert.ok(scenario.retainedCheckScopes.includes('second-repair/implementation'));
    assert.deepEqual(scenario.calls, [
      ...initial,
      'second/required-check-failed',
      'second/testing',
      'second/implementation',
      'check',
      'reviewer',
      'delivery',
    ]);
  });
}

test('provider failure can resume verification without repeating owner assignments', async () => {
  const scenario = new CandidateRepairScenario(false);
  scenario.failProvider = true;
  const failed = await scenario.run();
  assert(failed.kind === 'failed');
  assert.match(failed.reason, /Compose startup failed/);
  assert.deepEqual(scenario.calls, firstPass);
  scenario.failProvider = false;
  assert.equal((await scenario.run()).kind, 'merged');
  assert.deepEqual(scenario.calls, [...firstPass, 'check', 'reviewer', 'delivery']);
});

test('WFL-12: a restarted Host validates retained evidence once before resuming candidate review', async () => {
  const scenario = new CandidateRepairScenario(false, 'verification');
  assert.equal((await scenario.run()).kind, 'cancelled');
  const observations = scenario.retainedCheckPositions.slice();
  assert.ok(observations.length);
  assert.equal((await scenario.run(new AbortController().signal)).kind, 'merged');
  assert.deepEqual(scenario.retainedCheckPositions, [...observations, ...observations]);
  assert.deepEqual(scenario.calls.slice(-3), ['check', 'reviewer', 'delivery']);
});

test('WFL-12: the approved guide precedes retained verification of a correction', async () => {
  const scenario = new CandidateRepairScenario(false);
  scenario.guide = 'approved';
  scenario.implementationOnlyCorrection = true;
  assert.equal((await scenario.run()).kind, 'merged');
  assert.ok(
    scenario.calls.indexOf('retained') > scenario.calls.lastIndexOf('apply-guide'),
    scenario.calls.join(', '),
  );
});
