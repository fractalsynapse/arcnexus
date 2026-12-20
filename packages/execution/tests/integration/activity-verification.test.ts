import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Agent, AgentActivityHold } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { activities, type Milestone, type Plan } from '../../../direction/src/index.js';
import { Workflow } from '../../../workflow/src/index.js';
import {
  requestActivity,
  requestAuthority,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { steward } from '../../src/index.js';
import { recheckStewardActivity, verifyHostActivity } from '../../src/steward.js';
import { StewardFixture } from '../fixtures/steward.js';
import { ArchitectVerificationFixture, selection } from '../fixtures/architect-verification.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const milestone: Milestone = {
  id: 'required-checks',
  owner: 'owner',
  criteria: [{ id: 'works', description: 'Required verification passes' }],
  steps: activities.map((activity) => ({ activity, checklist: [] })),
};

const command = 'npm test -- owner';
function assign(task: StewardFixture['task'], mode = 'required') {
  const verification = ['npm test -- {owner}'];
  const review = { ...requestActivity, shell: { commands: ['npm test'] }, verification };
  const checkpoint = { ...review, profile: undefined, executor: 'host', shell: {} };
  const implementation = {
    ...review,
    shell: { commands: ['npm test', 'arc-edit'], optionalChecks: ['npm test'] },
  };
  const activities = {
    implementation,
    review: mode === 'host' ? checkpoint : mode === 'gate' ? review : requestActivity,
    checkpoint,
  };
  const capture = requestAuthority(
    {
      id: 'owner',
      owns: ['fixture.txt'],
      activityFlow: { sequence: Object.keys(activities), requested: [] },
      activities,
    },
    {},
    mode === 'applicable' ? { applicability: { [verification[0]!]: 'owner-test-suites' } } : {},
  );
  task.capture = { ...capture, source: task.capture.source };
}

/** Exercise host completion checks with explicit controlled model/check boundaries and real journal evidence. */
class VerificationScenario {
  readonly task: StewardFixture['task'];
  readonly checks: string[] = [];
  readonly requests: { id: string; expected: 'pass' }[] = [];
  readonly calls: string[] = [];
  status: number | 'not-applicable';
  private ownedByWorkflow = false;

  /** Model a completion claim that omits its required operation; no native pass is simulated here. */
  constructor(t: TestContext, status: VerificationScenario['status'], diagnostic?: string) {
    this.status = status;
    const root = mkdtempSync(join(tmpdir(), 'arcnexus-activity-verification-'));
    this.task = new StewardFixture(t, root).task;
    t.after(() => {
      if (!this.ownedByWorkflow) this.task.close();
    });
    assign(this.task);
    t.mock.method(
      this.task,
      'activate',
      async (_agent: Agent, { activity }: { activity: string }) => {
        this.calls.push(activity);
        return {
          kind: 'completed',
          summary: 'Check evidence recorded',
          edits: [],
          checks: this.requests,
        };
      },
    );
    this.observeChecks(t, diagnostic);
  }

  /** Record the controlled command exit separately from any scope-validation diagnostic. */
  private observeChecks(t: TestContext, diagnostic?: string) {
    t.mock.method(this.task, 'check', async (id: string, _signal: AbortSignal, scope: unknown) => {
      this.checks.push(id);
      const { status } = this;
      this.calls.push(`check:${status}`);
      const log = this.task.store(
        'controlled-verification.log',
        diagnostic ?? (status ? 'Required assertion failed' : 'Passed'),
      );
      const check = {
        id,
        command: 'controlled',
        args: [],
        cwd: this.task.worktree!,
        durationMs: 0,
        log,
        status,
        diagnostic,
      };
      this.task.note({ check, scope });
      return check;
    });
  }

  /** Run the real steward completion path against the accepted scoped milestone. */
  run() {
    return steward(
      new Agent(new Architecture()),
      this.task,
      milestone,
      'implementation',
      new AbortController().signal,
    );
  }

  /** Run the canonical cursor across the failing activity and its next agent. */
  runWorkflow(plan: Plan) {
    return this.workflow(plan).run(
      { directory: '.', goal: this.task.goal },
      {
        progress: ({ message }) => {
          if (message.startsWith('Repair ')) this.status = 0;
        },
      },
      new AbortController().signal,
    );
  }

  /** Use real steward execution with local fixture controls at the external boundaries. */
  private workflow(plan: Plan) {
    const agent = new Agent(new Architecture());
    return new Workflow({
      execution: {
        admit: async () => {
          this.ownedByWorkflow = true;
          return this.task;
        },
        assemble: async () => ({ digest: 'workflow-candidate', evidence: [] }),
      },
      direction: {
        plan: async () => ({ kind: 'plan', plan }),
        revise: async () => assert.fail('Ordinary activity failures repair locally'),
      },
      agent: {
        execute: (task, assignment, activity, signal) =>
          steward(agent, task, assignment, activity, signal),
      },
      verification: { assess: async () => this.review() },
      delivery: {
        integrate: async () => ({ kind: 'merged', commit: 'fixture', evidence: [] }),
      },
    });
  }

  /** Record the independent review boundary for the activity-order test. */
  private review() {
    this.calls.push('independent-review');
    return {
      kind: 'accepted' as const,
      candidate: 'workflow-candidate',
      criteria: ['works'],
      evidence: [],
    };
  }
}

test('EX-27: host runs declared activity verification before accepting an omitted check', async (t) => {
  const scenario = new VerificationScenario(t, 0);
  assert.equal((await scenario.run()).kind, 'completed');
  assert.deepEqual(scenario.checks, [command]);
});

test('EX-27: failed required verification returns to the same steward without a completion claim', async (t) => {
  const scenario = new VerificationScenario(t, 1);
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'repair');
  assert.equal(outcome.kind === 'repair' && outcome.activity, 'implementation');
  assert.deepEqual(scenario.checks, [command]);
});

test('WFL-12: a required verification failure repeats the activity before activating the next agent', async (t) => {
  const scenario = new VerificationScenario(t, 1);
  assert.equal((await scenario.runWorkflow(activityGatePlan())).kind, 'merged');
  assert.deepEqual(scenario.calls, [
    'implementation',
    'check:1',
    'implementation',
    'check:0',
    'review',
    'independent-review',
  ]);
});

/** Enable two ordered activities and leave unrelated fixture work inapplicable. */
function activityGatePlan(): Plan {
  return {
    focus: {
      purpose: 'Validate the repair gate',
      objectives: ['Pass checks'],
      constraints: ['Scope'],
    },
    milestones: [
      {
        ...milestone,
        steps: activities.map((activity) => ({
          activity,
          ...(activity === 'implementation' || activity === 'review'
            ? { checklist: [{ id: activity, criteria: ['works'], expected: 'Correct work' }] }
            : { checklist: [], inapplicable: 'Outside this test' }),
        })),
      },
    ],
  };
}

test('required-pass verification cannot be weakened by an expected-fail request', async (t) => {
  const scenario = new VerificationScenario(t, 1);
  t.mock.method(scenario.task, 'activate', async () => ({
    kind: 'completed',
    edits: [],
    checks: [{ id: command, expected: 'fail' }],
  }));
  const outcome = await scenario.run();
  assert(outcome.kind === 'blocked', JSON.stringify(outcome));
  assert.match(outcome.reason, /npm test -- owner.*pass/i);
  assert.deepEqual(scenario.checks, []);
});

test('a successful process exit with invalid scope returns to its same steward for repair', async (t) => {
  const scenario = new VerificationScenario(t, 0, 'Quality selection binding mismatch');
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'repair');
  assert.equal(outcome.kind === 'repair' && outcome.activity, 'implementation');
  assert.match(outcome.kind === 'repair' ? outcome.reason : '', /selection binding mismatch/);
});

test('Architect supplier handoff preserves the request without claiming required verification', async (t) => {
  const fixture = new ArchitectVerificationFixture(t);
  const task = await fixture.open();
  const request = {
    kind: 'supplier',
    owner: 'work',
    milestone: 'distinct-prerequisite',
    reason: 'A distinct public contribution is required.',
    question: 'Provide the missing behavior.',
  };
  t.mock.method(fixture.agent, 'activate', async () => request);
  const reply = await task.activate(fixture.agent, selection, {}, new AbortController().signal);
  assert.deepEqual(reply, request);
  assert(!task.observations<{ check?: unknown }>().some((event) => event.check));
});

test('EX-27: a required Host checkpoint does not advance on a skipped command', async (t) => {
  const { task } = new VerificationScenario(t, 'not-applicable');
  assign(task, 'host');
  const assigned = { ...milestone, intent: 'Finish required verification', dependsOn: [] };
  for (const retained of [assigned, milestone])
    await assert.rejects(
      verifyHostActivity(task, retained, 'review', new AbortController().signal),
      (error: unknown) =>
        error instanceof AgentActivityHold &&
        error.message.includes('not-applicable') &&
        error.evidence.length > 0,
    );
});

/** Expose writing only in Implementation, and apply the same declared check after it. */
function readOnlyGate(task: StewardFixture['task']): Milestone {
  assign(task, 'gate');
  return {
    ...milestone,
    intent: 'Repair current evidence',
    dependsOn: [],
    steps: ['implementation', 'review', 'checkpoint'].map((activity) => ({
      activity,
      checklist: [],
    })),
  };
}

test('EX-27: verification at read-only Review or a Host checkpoint rewinds to editable Implementation', async (t) => {
  const { task } = new VerificationScenario(t, 1);
  const assigned = readOnlyGate(task);
  const signal = new AbortController().signal;
  for (const outcome of [
    await steward(new Agent(new Architecture()), task, assigned, 'review', signal),
    await verifyHostActivity(task, assigned, 'checkpoint', signal),
  ]) {
    assert(outcome.kind === 'repair');
    assert.equal(outcome.activity, 'implementation');
  }
});

test('EX-27: a model assignment respects a captured optional owner test applicability', async (t) => {
  const { task } = new VerificationScenario(t, 'not-applicable');
  const assigned = { ...milestone, intent: 'Improve maintained documentation', dependsOn: [] };
  assign(task, 'applicable');
  const result = await steward(
    new Agent(new Architecture()),
    task,
    assigned,
    'implementation',
    new AbortController().signal,
  );
  assert.equal(result.kind, 'completed');
});

test('requested verification fails in steward order even for mandatory checks', async (t) => {
  const scenario = new VerificationScenario(t, 1);
  scenario.requests.push({ id: command, expected: 'pass' }, { id: 'npm test', expected: 'pass' });
  assert.equal((await scenario.run()).kind, 'repair');
  assert.deepEqual(scenario.checks, [command]);
});

test('a deferred passing gate preserves an older unresolved failure', async (t) => {
  const scenario = new VerificationScenario(t, 0);
  const scope = { owner: 'owner', activity: 'implementation', expected: 'pass' };
  for (const id of ['npm test', command]) {
    const log = scenario.task.store('failed.log', id + ' failed');
    scenario.task.note({ scope, check: { id, status: 1, log } });
  }
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'repair');
  assert.equal(outcome.failedCheck?.id, 'npm test');
});

test('retained verification cannot erase an outstanding optional failure', async (t) => {
  const scenario = new VerificationScenario(t, 0);
  const log = scenario.task.store('optional.log', 'failed');
  scenario.task.note({
    scope: { owner: 'owner', activity: 'implementation', expected: 'pass' },
    check: { id: 'npm test', status: 1, log },
  });
  const result = await recheckStewardActivity(scenario.task, milestone, 'implementation', t.signal);
  assert.equal(result?.failedCheck?.id, 'npm test');
});

test('Architect reports a failed prerequisite before the ownership command starts', async (t) => {
  const fixture = new ArchitectVerificationFixture(t);
  const task = await fixture.open();
  fixture.controlled(t, task, 1, {
    prerequisite: 'dependencies',
    reason: 'Dependency prerequisite failed; requested check declared-audit did not run.',
  });
  fixture.respond(t, 'proposal');
  await assert.rejects(
    fixture.architecture.propose(fixture.agent, task, undefined, new AbortController().signal),
    /Dependency prerequisite failed; requested check declared-audit did not run/,
  );
  assert.equal(fixture.inputs.length, 0);
});
