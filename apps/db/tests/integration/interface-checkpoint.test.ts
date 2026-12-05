import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Activity, Capture } from '../../../../packages/architecture/src/index.js';
import { nativeMergeReceiptMigration } from '../../../../packages/coordination/src/index.js';
import {
  bindAssignmentSequence,
  type Milestone,
  type Plan,
} from '../../../../packages/direction/src/index.js';
import {
  Workflow,
  type ActivityOutcome,
  type TaskEvent,
  type WorkflowServices,
} from '../../../../packages/workflow/src/index.js';
import { verifyPlatformDatabase } from '../../src/index.js';
import { migrate } from '../../src/migrations.js';
import { fixture, url } from '../fixtures/hosted-coordination.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

const checkpoint = 'b'.repeat(40);
const repairedCheckpoint = 'c'.repeat(40);
const activity: Activity = {
  role: 'engineer',
  profile: 'fixture',
  instructions: 'Exercise the approved scope.',
  operations: [],
  standards: [],
};
const flow = { sequence: ['documentation', 'implementation', 'review'], requested: [] };
const activities = { documentation: activity, implementation: activity, review: activity };
const compatibility = ['testing', 'implementation', 'review'];

const capture: Capture = {
  source: { root: '.', revision: 'a'.repeat(40), remote: '', paths: [], read: () => '' },
  project: {
    id: 'fixture',
    remote: '',
    contractRegistry: '',
    planTemplate: '',
    director: { component: 'coordination', activity: 'implementation' },
    verifier: { component: 'db-app', activity: 'review' },
  },
  components: {
    coordination: {
      id: 'coordination',
      purpose: 'Provide the migration',
      owns: [],
      activities,
      activityFlow: flow,
    },
    'db-app': {
      id: 'db-app',
      purpose: 'Register the migration',
      owns: [],
      activities: { ...activities, testing: activity },
      activityFlow: { ...flow, sequence: ['documentation', ...compatibility], compatibility },
    },
  },
  contracts: [],
  roles: {},
  profiles: {},
  operations: {},
  standards: {},
};

const producer = assignment('migration', 'coordination');
const supplier = bindAssignmentSequence(capture, {
  ...assignment('registration', 'db-app'),
  dependsOn: [producer.id],
  handoff: {
    from: producer.id,
    activity: 'implementation',
    paths: ['migration.ts'],
    checks: ['owner-tests'],
  },
});

function assignment(id: string, owner: string) {
  return {
    id,
    owner,
    intent: 'Verify ' + id,
    criteria: [{ id, description: 'Verify ' + id }],
    dependsOn: [],
  };
}

const initialPlan = {
  focus: {
    purpose: 'Register migration',
    objectives: ['Use the exact migration'],
    constraints: ['Retain acceptance'],
  },
  milestones: [bindAssignmentSequence(capture, producer), supplier],
};

/** Exercise PostgreSQL from before the target migration, with the actual Workflow cursor. */
class MigrationHandoff {
  readonly calls: string[] = [];
  readonly rechecks: string[] = [];
  readonly events: TaskEvent[] = [];
  private readonly workflow = new Workflow(this.services());
  private revision?: string;

  /** Start with a fresh database and a producer checkpoint that can be withheld. */
  constructor(
    private readonly db: Awaited<ReturnType<typeof fixture>>,
    private readonly ready: boolean,
    private readonly interrupt?: AbortController,
    private readonly planned = initialPlan,
    private readonly repair?: AbortController,
  ) {}

  /** Start or recover the retained task. */
  run(signal = new AbortController().signal) {
    return this.workflow.run(
      { directory: '.', goal: 'Register the exact migration', guide: 'approved' },
      { progress() {} },
      signal,
    );
  }

  /** Settle through the public workflow with deterministic actor effects and real database setup. */
  private services(): WorkflowServices {
    return {
      direction: {
        plan: async () => ({ kind: 'plan', plan: this.planned }),
        track: async () => 'fixture',
        revise: async (_session, plan, feedback) => this.routeRepair(plan, feedback.kind),
      },
      execution: this.execution(),
      agent: { execute: async (_session, work, step) => this.execute(work, step) },
      verification: {
        assess: async (_session, plan, candidate) => ({
          kind: 'accepted',
          candidate: candidate.digest,
          criteria: plan.milestones.flatMap(({ criteria }) => criteria.map(({ id }) => id)),
          evidence: [],
        }),
      },
      delivery: {
        integrate: async () => ({ kind: 'merged', commit: 'fixture-landing', evidence: [] }),
      },
    };
  }

  /** A checkpoint is available only after the first producer activation was retained. */
  private execution(): WorkflowServices['execution'] {
    return {
      admit: async () => ({
        capture,
        goal: 'Register migration',
        record: (event) => this.record(event),
        history: () => this.events,
        finish() {},
        close() {},
      }),
      prepare: async () => {},
      applyGuide: async () => {},
      assemble: async () => ({ digest: 'candidate', evidence: [] }),
      checkpoint: async (_session, activation) => {
        if (activation.outcome.kind === 'supplier' && this.ready)
          this.revision = this.revision ? repairedCheckpoint : checkpoint;
        this.events.push({ activation });
        if (activation.milestone === supplier.id && activation.step === 'review')
          this.interrupt?.abort();
      },
      recheckCompleted: async (_session, work, activity): Promise<undefined> => {
        this.rechecks.push(work.id + '/' + activity);
      },
      confirmHandoff: (_session, assignment) => {
        assert.equal(assignment.id, supplier.id);
        if (!this.revision) throw new Error('No confirmed producer checkpoint');
        return this.revision;
      },
    };
  }

  /** Route only the DB escalation to its original producer without editing the accepted assignments. */
  private routeRepair(plan: Plan | undefined, kind: string) {
    assert(this.repair && plan && kind === 'escalation', 'Unexpected Direction revision');
    const [db, coordination] = plan.milestones;
    assert(db?.id === supplier.id && coordination?.id === producer.id);
    return { kind: 'plan', plan: { ...plan, milestones: [coordination, db] } };
  }

  /** Interrupt immediately after the replacement plan is durable to exercise ordinary replay. */
  private record(event: TaskEvent) {
    this.events.push(event);
    if ('plan' in event && event.plan.milestones[0]?.checkpoint === repairedCheckpoint)
      this.repair?.abort();
  }

  /** Run production setup only in the existing supplier, then verify from the resumed producer. */
  private async execute(work: Milestone, step: string): Promise<ActivityOutcome> {
    this.calls.push(work.id + '/' + step);
    if (step === 'implementation' && work.id === supplier.id) {
      if (this.repair && work.checkpoint === checkpoint) return this.rejectBrokenMigration();
      await this.db.setup.migrate();
    } else if (step === 'implementation' && work.id === producer.id) {
      if (!this.revision || (this.repair && this.revision === checkpoint))
        return this.requestRegistration();
      await verifyPlatformDatabase(this.db.database);
    }
    return { kind: 'completed', evidence: [] };
  }

  /** Preserve the old database state and return the exact producer failure through Direction. */
  private async rejectBrokenMigration(): Promise<ActivityOutcome> {
    await assert.rejects(
      migrate(this.db.database, [{ ...nativeMergeReceiptMigration, sql: 'SELECT $;' }]),
      { code: '42601' },
    );
    return {
      kind: 'escalation',
      reason: 'PostgreSQL refused the producer SQL',
      question: 'Return the correction to Coordination',
      criteria: [supplier.id],
      evidence: ['refused-sql.log'],
    };
  }

  /** Use the same admitted DB assignment before and after repairing its input. */
  private async requestRegistration(): Promise<ActivityOutcome> {
    await assert.rejects(
      verifyPlatformDatabase(this.db.database),
      /Platform migration unavailable/,
    );
    return {
      kind: 'supplier',
      owner: supplier.owner,
      milestone: supplier.id,
      criterion: supplier.criteria[0]!.id,
      reason: 'Register the committed migration',
      evidence: ['migration-export.log'],
    };
  }
}

test(
  'the existing DB supplier applies a real migration once and resumes the producer before review',
  { skip: !url },
  async (t: TestContext) => {
    const run = new MigrationHandoff(await fixture(t, nativeMergeReceiptMigration.id), true);
    const result = await run.run();
    assert.equal(result.kind, 'merged', JSON.stringify(result));
    assert.deepEqual(run.calls, [
      'migration/documentation',
      'migration/implementation',
      'registration/testing',
      'registration/implementation',
      'registration/review',
      'migration/implementation',
      'migration/review',
    ]);
    const accepted = run.events.findLast((event) => 'plan' in event);
    assert.deepEqual(
      accepted?.plan.milestones.map(({ id }) => id),
      ['registration', 'migration'],
    );
    assert.deepEqual(accepted?.plan.milestones[0], { ...supplier, checkpoint });
    assert.equal(accepted?.supplier?.milestone, supplier.id);
  },
);

test(
  'a missing producer checkpoint holds without opening a second DB assignment',
  { skip: !url },
  async (t) => {
    const run = new MigrationHandoff(await fixture(t, nativeMergeReceiptMigration.id), false);
    assert.deepEqual(await run.run(), {
      kind: 'blocked',
      reason: 'No confirmed producer checkpoint',
      evidence: ['migration-export.log'],
    });
    assert.deepEqual(run.calls, ['migration/documentation', 'migration/implementation']);
  },
);

test(
  'restart after the DB checkpoint reuses its completion without reapplying the migration',
  { skip: !url },
  async (t) => {
    const interrupted = new AbortController();
    const run = new MigrationHandoff(
      await fixture(t, nativeMergeReceiptMigration.id),
      true,
      interrupted,
    );
    assert.equal((await run.run(interrupted.signal)).kind, 'cancelled');
    const result = await run.run();
    assert.equal(result.kind, 'merged', JSON.stringify(result));
    assert.equal(run.calls.filter((call) => call === 'registration/implementation').length, 1);
    assert.equal(run.calls.at(-1), 'migration/review');
  },
);

test(
  'an approved DB assignment with only a completion dependency holds instead of duplicating registration',
  { skip: !url },
  async (t) => {
    const { handoff: _handoff, ...ordinary } = supplier;
    const plan = {
      ...initialPlan,
      milestones: [
        initialPlan.milestones[0]!,
        bindAssignmentSequence(capture, {
          ...ordinary,
          intent: ordinary.intent!,
          dependsOn: ordinary.dependsOn!,
        }),
      ],
    };
    const run = new MigrationHandoff(
      await fixture(t, nativeMergeReceiptMigration.id),
      true,
      undefined,
      plan,
    );
    const result = await run.run();
    assert.equal(result.kind, 'blocked');
    assert.match(
      'reason' in result ? result.reason : '',
      /Supplier registration already depends on migration/,
    );
    assert.deepEqual(run.calls, ['migration/documentation', 'migration/implementation']);
  },
);

test(
  'a corrected producer checkpoint resumes the same DB assignment with both revisions retained',
  { skip: !url },
  async (t: TestContext) => {
    const repair = new AbortController();
    const db = await fixture(t, nativeMergeReceiptMigration.id);
    const run = new MigrationHandoff(db, true, undefined, initialPlan, repair);
    const interrupted = await run.run(repair.signal);
    assert.equal(interrupted.kind, 'cancelled', JSON.stringify(interrupted));
    const result = await run.run();
    assert.equal(result.kind, 'merged', JSON.stringify(result));
    const handedOff = run.events.flatMap((event) =>
      'plan' in event && event.supplier ? [event.plan.milestones[0]] : [],
    );
    assert.deepEqual(handedOff, [
      { ...supplier, checkpoint },
      { ...supplier, checkpoint: repairedCheckpoint },
    ]);
    assert.equal(run.calls.filter((call) => call === 'registration/testing').length, 1);
    assert.deepEqual(run.rechecks, ['registration/testing']);
    assert.equal(run.calls.filter((call) => call === 'registration/implementation').length, 2);
    assert.equal(run.calls.filter((call) => call === 'registration/review').length, 1);
    assert.equal(run.calls.at(-1), 'migration/review');
    await verifyPlatformDatabase(db.database);
  },
);
