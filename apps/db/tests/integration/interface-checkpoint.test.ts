import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Activity, Capture } from '../../../../packages/architecture/src/index.js';
import { nativeMergeReceiptMigration } from '../../../../packages/coordination/src/index.js';
import {
  bindAssignmentSequence,
  type Milestone,
} from '../../../../packages/direction/src/index.js';
import {
  Workflow,
  type ActivityOutcome,
  type TaskEvent,
  type WorkflowServices,
} from '../../../../packages/workflow/src/index.js';
import { verifyPlatformDatabase } from '../../src/index.js';
import { fixture, url } from '../fixtures/hosted-coordination.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

const checkpoint = 'b'.repeat(40);
const activity: Activity = {
  role: 'engineer',
  profile: 'fixture',
  instructions: 'Exercise the approved scope.',
  operations: [],
  standards: [],
};
const flow = { sequence: ['documentation', 'implementation', 'review'], requested: [] };
const activities = { documentation: activity, implementation: activity, review: activity };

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
      activities,
      activityFlow: { ...flow, compatibility: ['implementation', 'review'] },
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
  readonly events: TaskEvent[] = [];
  private readonly workflow = new Workflow(this.services());
  private committed = false;

  /** Start with a fresh database and a producer checkpoint that can be withheld. */
  constructor(
    private readonly db: Awaited<ReturnType<typeof fixture>>,
    private readonly ready: boolean,
    private readonly interrupt?: AbortController,
    private readonly planned = initialPlan,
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
        revise: async () => assert.fail('Approved checkpoint unexpectedly called Direction'),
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
        record: (event) => this.events.push(event),
        history: () => this.events,
        finish() {},
        close() {},
      }),
      prepare: async () => {},
      applyGuide: async () => {},
      assemble: async () => ({ digest: 'candidate', evidence: [] }),
      checkpoint: async (_session, activation) => {
        if (activation.outcome.kind === 'supplier' && this.ready) this.committed = true;
        this.events.push({ activation });
        if (activation.milestone === supplier.id && activation.step === 'review')
          this.interrupt?.abort();
      },
      confirmHandoff: (_session, assignment) => {
        assert.equal(assignment.id, supplier.id);
        if (!this.committed) throw new Error('No confirmed producer checkpoint');
        return checkpoint;
      },
    };
  }

  /** Run production setup only in the existing supplier, then verify from the resumed producer. */
  private async execute(work: Milestone, step: string): Promise<ActivityOutcome> {
    this.calls.push(work.id + '/' + step);
    if (step === 'implementation' && work.id === supplier.id) {
      await this.db.setup.migrate();
    } else if (step === 'implementation' && work.id === producer.id) {
      if (!this.committed) {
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
      await verifyPlatformDatabase(this.db.database);
    }
    return { kind: 'completed', evidence: [] };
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
