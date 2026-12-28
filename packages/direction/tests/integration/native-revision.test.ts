import { textDigest } from '../../../foundation/src/index.js';
import { milestone, directionCatalog, setAssignmentSequence } from '../fixtures/revision.js';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Agent, AgentActivityHold } from '../../../agent/src/index.js';
import { Architecture, type Capture, type TaskContext } from '../../../architecture/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { HostTask } from '../../../execution/src/index.js';
import { Workflow, type WorkflowServices } from '../../../workflow/src/index.js';
import {
  activities,
  bindAssignmentSequence,
  direct,
  type DirectionResult,
  type Feedback,
  type Milestone,
  type Plan,
} from '../../src/index.js';

export const suite = { owner: 'direction', level: 'integration', tags: ['regression'] } as const;

/** Exercise native Direction and the real shared request builder with an isolated journal. */
class NativeRevision {
  readonly root = mkdtempSync(join(tmpdir(), 'arcnexus-director-revision-'));
  readonly agent = new Agent(new Architecture());
  readonly plan: Plan = {
    focus: { purpose: 'Deliver', objectives: ['Improve'], constraints: ['Retain authority'] },
    milestones: [
      ...Array.from({ length: 200 }, (_, i) => milestone(`completed-${i}`)),
      milestone('pending'),
    ],
  };
  readonly task = this.createTask();
  readonly historicalArtifact = this.task.store(
    'historical-transcript.jsonl',
    'Retained older transcript',
  );
  private closed = false;
  private reviews = 0;
  readonly inputs: { data: TaskContext; rendered: string }[] = [];
  readonly replies: unknown[] = [];

  /** Replace only the external provider; preserve real request rendering and immutable artifacts. */
  constructor(t: TestContext, completed = 200) {
    t.mock.method(this.task, 'close', () => this.close());
    t.after(() => {
      this.close();
      rmSync(this.root, { recursive: true, force: true });
    });
    this.retainHistory(completed);
    t.mock.method(
      this.task,
      'activate',
      async (
        _agent: Agent,
        selection: { component: string; activity: string },
        data: TaskContext,
      ) => {
        const request = this.agent.prepareRequest(this.task.capture, selection, {
          ...data,
          goal: this.task.goal,
          worktree: this.root,
        });
        this.inputs.push({ data, rendered: request.request.input });
        return this.replies.shift();
      },
    );
  }

  /** Seed completed activity positions and retain complete answers and failed observations. */
  private retainHistory(completed: number) {
    this.task.record({ plan: this.plan });
    const cursors = Object.fromEntries(
      this.plan.milestones.slice(0, completed).map(({ id }) => [id, 5]),
    );
    this.task.record({ position: { completed, activities: { ...cursors, pending: 2 } } });
    this.task.note({
      retainedAnswer: 'The complete earlier answer',
      failure: 'Retained failed check',
    });
  }

  /** Supply the committed fixture source without consulting the real repository. */
  private capture(): Capture {
    const catalog = directionCatalog();
    return {
      ...catalog,
      source: {
        root: this.root,
        remote: catalog.project.remote,
        revision: 'captured',
        paths: [],
        read: () => 'Fixture plan template',
      },
    };
  }

  /** Open the fixture's real journal and native host without production admission. */
  private createTask() {
    const capture = this.capture();
    const journal = new Coordination(this.root).admit(capture.source.remote, 'Fixture goal');
    assert('close' in journal);
    return new HostTask(
      {
        capture,
        common: this.root,
        executable: '',
        base: 'staging',
        fresh: true,
        storage: this.root,
      },
      'Fixture goal',
      journal,
    );
  }

  /** Release fixture resources once, including when Workflow already closed the session. */
  private close() {
    if (this.closed) return;
    this.task.journal.close();
    this.closed = true;
  }

  readonly services: WorkflowServices = {
    execution: {
      admit: async () => this.task,
      assemble: async () => ({ digest: `candidate-${this.reviews}`, evidence: [] }),
    },
    direction: {
      plan: async () => assert.fail('Must retain the accepted plan'),
      revise: (session, plan, feedback, signal) =>
        direct(this.agent, session, signal, { plan, feedback }),
    },
    agent: { execute: async () => ({ kind: 'completed', evidence: [] }) },
    verification: {
      assess: async (_session, plan, candidate) =>
        this.reviews++ === 0
          ? {
              kind: 'rejected',
              candidate: candidate.digest,
              findings: [
                {
                  owner: 'direction',
                  criterion: 'pending',
                  reason: 'Repair current finding',
                  evidence: ['review.log'],
                },
              ],
            }
          : {
              kind: 'accepted',
              candidate: candidate.digest,
              criteria: [
                ...new Set(plan.milestones.flatMap(({ criteria }) => criteria.map(({ id }) => id))),
              ],
              evidence: [],
            },
    },
    delivery: {
      integrate: async () => {
        this.assertAcceptance();
        return { kind: 'merged', commit: 'staged', evidence: [] };
      },
    },
  };

  /** Inspect canonical acceptance before Workflow closes its real journal connection. */
  private assertAcceptance() {
    const accepted = this.task.history().findLast((event) => 'plan' in event);
    assert(accepted && 'plan' in accepted);
    assert.deepEqual(accepted.plan.milestones.slice(0, 201), this.plan.milestones);
  }

  /** Invoke the unchanged SDK boundary with a canonical host plan and feedback. */
  revise(feedback: Feedback, initial = false) {
    const plan = initial ? undefined : this.plan;
    return direct(this.agent, this.task, new AbortController().signal, { plan, feedback });
  }

  /** Verify the serialized request is bounded while its immutable references remain complete. */
  assertBounded() {
    const input = this.inputs.at(-1)!;
    assert(!input.rendered.includes('completed-199'));
    assert(!input.rendered.includes(this.historicalArtifact));
    const context = (
      input.data.assignment as {
        revisionContext: { acceptedPlan: string; retainedEvidence: string };
      }
    ).revisionContext;
    assert.deepEqual(JSON.parse(readFileSync(context.acceptedPlan, 'utf8')), this.plan);
    assert.match(readFileSync(context.retainedEvidence, 'utf8'), /complete earlier answer/);
    assert.match(readFileSync(context.retainedEvidence, 'utf8'), /Retained failed check/);
  }
}

test('DI-1: the native Director receives the assignment shape and the Host adds every declared activity', async (t) => {
  const fixture = new NativeRevision(t, 0);
  const { task } = fixture;
  const sequence = ['documentation', 'cross-check'];
  setAssignmentSequence(task, sequence);
  const { focus } = fixture.plan;
  const planned = {
    id: 'requested-change',
    owner: 'direction',
    intent: 'Record and verify the new handoff',
    criteria: [{ id: 'handoff', description: 'The receiving activity remains accountable.' }],
    dependsOn: [],
  };
  fixture.replies.push({ kind: 'plan', plan: { focus, milestones: [planned] } });
  const signal = new AbortController().signal;
  const result = (await direct(fixture.agent, task, signal)) as DirectionResult;
  assert(result.kind === 'plan');
  assert.deepEqual(
    result.plan.milestones[0]?.steps.map(({ activity }) => activity),
    sequence,
  );
  const supplied = fixture.inputs[0]?.data.assignment as {
    plan: { plan: { milestones: object[] } };
  };
  assert.equal('revision' in supplied, false);
  assert.equal('question' in supplied, false);
  assertAssignmentFields(supplied.plan.plan.milestones[0]!);
});
function assertAssignmentFields(value: object) {
  const fields = Object.keys(value).sort();
  assert.deepEqual(
    fields,
    'behavior catalogPaths checkpointFrom contract contribution criteria dependsOn id intent owner'.split(
      ' ',
    ),
  );
}
test('the actual native request omits completed work and reconstructs its partial pending milestone', async (t) => {
  const fixture = new NativeRevision(t);
  fixture.replies.push({
    kind: 'plan',
    plan: {
      milestones: [{ id: 'pending', steps: fixture.plan.milestones[200]!.steps.slice(2) }],
    },
  });
  const result = await fixture.revise({
    kind: 'answer',
    question: 'Boundary?',
    answer: 'Keep it',
    evidence: [],
  });
  fixture.assertBounded();
  assert.deepEqual(result, { kind: 'plan', plan: fixture.plan });
});

test('initial native repair still requests a complete plan with the exact diagnostic', async (t) => {
  const fixture = new NativeRevision(t);
  fixture.replies.push({
    kind: 'plan',
    plan: { focus: fixture.plan.focus, milestones: fixture.plan.milestones.map(assignment) },
  });
  await fixture.revise({ kind: 'plan-repair', diagnostic: 'plan.focus: expected object' }, true);
  const input = fixture.inputs[0]!;
  assert.match(input.rendered, /plan.focus: expected object/);
  assert(!input.rendered.includes('pending Director response'));
  assert('focus' in (input.data.assignment as { plan: { plan: object } }).plan.plan);
});

test('the unchanged Workflow repairs a native pending response and retains completed acceptance', async (t) => {
  const fixture = new NativeRevision(t, 201);
  const correction = correctionFor(fixture.plan);
  fixture.replies.push(
    { kind: 'plan', plan: { milestones: [{ ...correction, owner: 42 }] } },
    { kind: 'plan', plan: { milestones: [correction] } },
  );
  const result = await new Workflow(fixture.services).run(
    { directory: fixture.root, goal: fixture.task.goal },
    { progress() {} },
    new AbortController().signal,
  );
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  assert.equal(fixture.inputs.length, 2);
  assert.match(fixture.inputs[1]!.rendered, /owner: expected string, received number/);
  assert(fixture.inputs.every(({ rendered }) => !rendered.includes('completed-199')));
});

/** Build distinct new correction work with the original engineering acceptance. */
function correctionFor(plan: Plan) {
  return { ...assignment(plan.milestones[200]!), id: 'correction' };
}

function assignment({ id, owner, criteria }: Milestone) {
  return { id, owner, criteria, intent: 'Complete ' + id, dependsOn: [] };
}

test('successive distinct native revision errors return to Direction before delivery', async (t) => {
  const fixture = new NativeRevision(t, 201);
  const correction = correctionFor(fixture.plan);
  fixture.replies.push(
    { kind: 'plan', plan: { milestones: [{ ...correction, owner: 42 }] } },
    { kind: 'plan', plan: { milestones: [{ ...correction, dependsOn: null }] } },
    { kind: 'plan', plan: { milestones: [correction] } },
  );
  const outcome = await new Workflow(fixture.services).run(
    { directory: fixture.root, goal: fixture.task.goal },
    { progress() {} },
    new AbortController().signal,
  );
  assert.equal(outcome.kind, 'merged', JSON.stringify(outcome));
  assert.equal(fixture.inputs.length, 3);
  assert.match(fixture.inputs[1]!.rendered, /owner: expected string, received number/);
  assert.match(fixture.inputs[2]!.rendered, /dependsOn: expected array, received null/);
});

test('a repeated unchanged native validation error holds without another Director call', async (t) => {
  const fixture = new NativeRevision(t, 201);
  const delivery = t.mock.method(fixture.services.delivery, 'integrate');
  const invalid = { ...correctionFor(fixture.plan), owner: 42 };
  fixture.replies.push(
    ...Array.from({ length: 2 }, () => ({ kind: 'plan', plan: { milestones: [invalid] } })),
  );
  const outcome = await new Workflow(fixture.services).run(
    { directory: fixture.root, goal: fixture.task.goal },
    { progress() {} },
    new AbortController().signal,
  );
  assert.equal(outcome.kind, 'blocked', JSON.stringify(outcome));
  assert.match(
    'reason' in outcome ? outcome.reason : '',
    /owner: expected string, received number/,
  );
  assert.equal(fixture.inputs.length, 2);
  assert.equal(delivery.mock.callCount(), 0);
  fixture.assertBounded();
});

test('cancellation during a rejected Director reply stops before another repair call', async (t) => {
  const fixture = new NativeRevision(t, 201);
  const controller = new AbortController();
  const invocation = t.mock.method(fixture.task, 'activate', async () => {
    controller.abort();
    return undefined;
  });
  const outcome = await new Workflow(fixture.services).run(
    { directory: fixture.root, goal: fixture.task.goal },
    { progress() {} },
    controller.signal,
  );
  assert.equal(outcome.kind, 'cancelled');
  assert.equal(invocation.mock.callCount(), 1);
});

test('Direction must run activity verification before accepting its reply', async (t) => {
  const fixture = new NativeRevision(t);
  const id = 'cat guide.txt';
  fixture.task.capture = { ...directionCatalog(id), source: fixture.task.capture.source };
  fixture.task.worktree = fixture.root;
  const log = fixture.task.store('fixture-check.log', 'Planning check failed');
  const check = t.mock.method(fixture.task, 'check', async () => ({
    id,
    command: 'cat',
    args: ['guide.txt'],
    cwd: fixture.root,
    durationMs: 0,
    log,
    status: 1,
  }));
  fixture.replies.push({
    kind: 'plan',
    plan: { focus: fixture.plan.focus, milestones: fixture.plan.milestones.map(assignment) },
  });
  await assert.rejects(
    direct(fixture.agent, fixture.task, new AbortController().signal),
    (error: unknown) => error instanceof AgentActivityHold && error.evidence.includes(log),
  );
  assert.equal(check.mock.callCount(), 1);
});

test('native revisions distinguish a completed supplier and name the exact supervised regression route', async (t) => {
  const fixture = new NativeRevision(t);
  const command = 'npm test -- supplied';
  fixture.task.record({ position: { completed: 200, activities: { pending: 1 } } });
  supervise(t, fixture.task.capture, command);
  fixture.replies.push({
    kind: 'plan',
    plan: { milestones: [{ id: 'pending', steps: fixture.plan.milestones[200]!.steps.slice(1) }] },
  });
  await fixture.revise({
    kind: 'supplier',
    owner: 'direction',
    milestone: 'completed-199',
    criterion: 'completed-199',
    requester: 'pending',
    reason: 'Rejected dispatch',
    evidence: [],
  });
  const input = fixture.inputs.at(-1)!.rendered;
  assert.match(input, /completedSupplier/);
  assert.match(input, /arc-expect/);
  assert(input.includes(command));
});

function supervise(t: TestContext, capture: Capture, command: string) {
  const inspect = capture.inspectVerification.bind(capture);
  t.mock.method(capture, 'inspectVerification', (owner: string, step: string) => {
    const view = inspect(owner, step);
    return {
      ...view,
      grants: {
        ...view.grants,
        shell: {
          ...view.grants.shell,
          commands: ['arc-expect'],
          supervisedChecks: [command],
          optionalChecks: [command],
        },
      },
    };
  });
}

test('Direction advances an explicitly linked checkpoint supplier without another model turn', async (t) => {
  const fixture = new NativeRevision(t);
  const { task } = fixture;
  const storage = { ...task.capture.components.direction!, id: 'storage' };
  task.capture = { ...task.capture, components: { ...task.capture.components, storage } };
  const assignment = (id: string, owner: string) =>
    bindAssignmentSequence(task.capture, { ...milestone(id), owner, intent: id, dependsOn: [] });
  const requester = assignment('pending', 'direction');
  const other = assignment('later', 'direction');
  const supplier = { ...assignment('migration', 'storage'), checkpointFrom: requester.id };
  fixture.plan.milestones = [...fixture.plan.milestones.slice(0, 200), requester, other, supplier];
  const feedback = {
    kind: 'supplier',
    owner: supplier.owner,
    requester: requester.id,
    milestone: supplier.id,
    criterion: supplier.id,
    reason: 'Need migration',
    evidence: [],
  } as const;
  const result = (await fixture.revise(feedback)) as DirectionResult;
  assert.equal(fixture.inputs.length, 0);
  assert.equal(result.kind, 'plan');
  assert.deepEqual(result.plan.milestones.slice(200), [supplier, requester, other]);
  assert.equal(fixture.plan.milestones[200], requester);
  supplier.dependsOn = [other.id];
  fixture.replies.push({ kind: 'question', question: 'Resolve the prerequisite', evidence: [] });
  assert.equal(((await fixture.revise(feedback)) as DirectionResult).kind, 'question');
  assert.equal(fixture.inputs.length, 1);
});

for (const stale of [false, true, 'missing'] as const)
  test(
    'DI-1: captured graph checks source and resolves every activity, stale=' + stale,
    async (t) => {
      const fixture = new NativeRevision(t, 0);
      const { task } = fixture;
      const plan = installGraph(fixture, stale);
      fixture.replies.push({ kind: 'plan', plan });
      const result = (await direct(fixture.agent, task, t.signal)) as DirectionResult;
      assert.equal(fixture.inputs.length, Number(!!stale));
      assert(result.kind === 'plan');
      const steps = result.plan.milestones[0]!.steps;
      assert.deepEqual(
        steps.map((step) => step.activity),
        activities,
      );
    },
  );

function installGraph(fixture: NativeRevision, stale: boolean | 'missing') {
  const { task } = fixture;
  const path = '.arc/architecture/assignments/' + textDigest(task.goal) + '.json';
  const { id, owner, criteria } = milestone('pending');
  const plan = {
    focus: fixture.plan.focus,
    milestones: [{ id, owner, criteria, intent: 'Retain behavior', dependsOn: [] }],
  };
  const baseline = 'a'.repeat(40);
  task.capture = {
    ...task.capture,
    project: {
      ...task.capture.project,
      architect: { component: 'other', activity: 'research' },
    },
    source: {
      ...task.capture.source,
      files: [path],
      read: () => JSON.stringify({ baseline, plan }),
      changedSince: () => {
        if (stale === 'missing') throw new Error('Unavailable ancestor');
        return [{ path: stale ? 'unrelated' : path, kind: 'A' }];
      },
    },
  };
  return plan;
}
