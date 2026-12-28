import { probeFixture } from '../fixtures/runner-probe.js';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import {
  Architecture,
  type ActivitySelection,
  type TaskContext,
} from '../../../architecture/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { bindAssignmentSequence, track, type Plan } from '../../../direction/src/index.js';
import { GitHub } from '../../../collaboration/src/index.js';
import {
  Workflow,
  type TaskInput,
  type TaskObserver,
  type TaskSession,
  type WorkflowServices,
} from '../../../workflow/src/index.js';
import type { Candidate, Verdict } from '../../../verification/src/index.js';
import { approveStewardBatch, Execution } from '../../src/index.js';
import { git, gitSource } from '../../src/git.js';
import { serviceCheck, AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

/** Verify the actual outer Workflow and normal task lifecycle against real approved bytes and journals. */
class ArchitectureDeliveryScenario {
  readonly fixture;
  readonly workflow;
  readonly calls: string[] = [];
  private probe?: ReturnType<typeof probeFixture>;

  /** Substitute agent and delivery ports only; preserve real guide application, Git and Coordination. */
  constructor(
    t: TestContext,
    requiredCheckStatus?: number,
    private readonly staged = false,
  ) {
    this.fixture = new AdoptionFixture(
      t,
      'check',
      'cat src/service.txt',
      requiredCheckStatus !== undefined,
      staged,
    );
    this.fixture.controlAvailability(t);
    if (requiredCheckStatus !== undefined) this.observeCheck(t, requiredCheckStatus);
    t.mock.method(this.fixture.task, 'cleanup', () => {});
    t.mock.method(this.fixture.parent, 'close', () => {});
    if (staged) this.observeDrafts(t);
    this.workflow = new Workflow(this.services());
  }

  /** Observe the resolved verification operation on the assembled checkout. */
  private observeCheck(t: TestContext, status: number) {
    const { task } = this.fixture;
    t.mock.method(task, 'check', async (id: string, _signal: AbortSignal, scope: unknown) => {
      this.calls.push('architect-verification');
      assert.equal(id, 'cat src/service.txt');
      assert.deepEqual(scope, {
        owner: 'architecture',
        activity: 'updating',
        expected: 'pass',
        activityVerification: { mode: 'completion' },
      });
      assert(task.capture.components.architecture?.activities.updating?.verification?.includes(id));
      return {
        id,
        command: 'cat',
        args: ['src/service.txt'],
        cwd: this.fixture.workspace,
        log: task.store('service-check.log', 'Controlled verification fixture'),
        durationMs: 0,
        status,
      };
    });
  }

  /** Run the same transport-neutral Architecture operation used by the CLI. */
  async run(continuation?: TaskInput['continuation'], answer?: TaskObserver['answer']) {
    return this.workflow.update(
      this.fixture.workspace,
      undefined,
      { progress: () => {}, answer },
      new AbortController().signal,
      undefined,
      undefined,
      continuation,
    );
  }

  /** Compose the production execution port with controlled actor and delivery responses. */
  private services(): WorkflowServices {
    const { parent } = this.fixture;
    const storage = parent.config.storage;
    const native = new Execution(new Architecture(), new Coordination(storage), storage);
    return {
      architecture: {
        propose: () => this.propose(),
      },
      execution: this.executionPort(native),
      direction: {
        track: async () => '10',
        plan: async () => ({ kind: 'plan', plan: this.plan() }),
        revise: async () => {
          throw new Error('Unexpected replanning');
        },
      },
      agent: {
        approveProtectedChanges: (_session, milestone, signal) =>
          approveStewardBatch(this.fixture.task, new Agent(new Architecture()), milestone, signal),
        execute: async (_session, milestone, activity) => this.activity(milestone.owner, activity),
      },
      verification: { assess: async (_session, _plan, candidate) => this.review(candidate) },
      delivery: { integrate: async () => this.integrate() },
    };
  }

  /** Keep real execution behavior while admitting the fixture's isolated journal. */
  private executionPort(native: Execution): WorkflowServices['execution'] {
    return {
      admit: async (input, _signal, ancestor) => this.admit(input, ancestor),
      prepare: native.prepare.bind(native),
      checkpoint: native.checkpoint.bind(native),
      applyGuide: native.applyGuide.bind(native),
      guideReview: native.guideReview.bind(native),
      assemble: native.assemble.bind(native),
      validateAssignments: native.validateAssignments.bind(native),
      completeAssignment: native.completeAssignment.bind(native),
    };
  }

  /** Record whether the scenario requested a new assessment and obtain its exact approval. */
  private async propose() {
    this.calls.push('assessment');
    await this.fixture.approve();
    return {
      kind: 'approved' as const,
      proposal: this.fixture.proposal,
      report: this.fixture.parent.evidence[0]!,
    };
  }

  /** Require each nested task to retain the real foreground parent rather than compete for admission. */
  private admit(input: TaskInput, ancestor?: TaskSession) {
    if (input.architecture) return this.fixture.parent;
    assert.equal(ancestor, this.fixture.parent);
    assert.equal(input.guide, this.fixture.proposal.id);
    return this.fixture.task;
  }

  /** Supply an explicit actor-authored fixture plan through the ordinary Direction port. */
  private plan(): Plan {
    this.calls.push('director');
    if (this.probe) {
      const { task } = this.fixture;
      this.probe.observed.revision = task.capture.source.revision;
      task.note({ commandAvailability: this.probe.observed });
    }
    for (const file of this.fixture.proposal.files)
      assert.equal(gitSource(this.fixture.workspace, 'HEAD', file.path), file.content);
    return {
      focus: {
        purpose: 'Assess the approved amendment',
        objectives: ['Check applicability'],
        constraints: ['Host-only exact guide writes'],
      },
      milestones: this.plannedMilestones(),
    };
  }

  /** Derive the fixture's exact milestone steps with the same assignment binder as Direction. */
  private plannedMilestones(): Plan['milestones'] {
    const { proposal, task } = this.fixture;
    const assignments = proposal.assignments ?? [
      { id: 'prerequisite', owner: 'service', purpose: proposal.purpose, dependsOn: [] },
    ];
    return assignments.map(({ id, owner, purpose, dependsOn }) =>
      bindAssignmentSequence(task.capture, {
        id,
        owner,
        intent: purpose,
        dependsOn,
        criteria: [
          {
            id: id + '-outcome',
            description: 'The proposal applies to the original service requirement',
          },
        ],
      }),
    );
  }

  /** Inspect actual candidate contents at the independent-review boundary. */
  private review(candidate: Candidate): Verdict {
    this.calls.push('independent-review');
    assert(serviceCheck(this.fixture.task));
    return {
      kind: 'accepted',
      candidate: candidate.digest,
      criteria: this.fixture.proposal.assignments?.map(({ id }) => id + '-outcome') ?? [
        'exact-approved-guide',
      ],
      evidence: this.fixture.task.evidence,
    };
  }

  /** Record external delivery separately from the local host-write and candidate assertions. */
  private integrate() {
    this.calls.push('delivery');
    return {
      kind: 'merged' as const,
      commit: 'fixture-staging-commit',
      evidence: this.fixture.task.evidence,
    };
  }

  /** Require the next steward to consume adopted authority while keeping the engineering base intact. */
  private activity(owner: string, step: string) {
    this.calls.push(owner + '/' + step);
    if (this.staged) {
      const { workspace, contract, dependent } = this.fixture;
      assert.equal(
        gitSource(workspace, 'HEAD', owner === 'service' ? contract : dependent),
        `# ${owner} reviewed\n`,
      );
    }
    assert(serviceCheck(this.fixture.task));
    assert.equal(this.fixture.task.config.capture, this.fixture.parent.config.capture);
    return { kind: 'completed' as const, evidence: [] };
  }

  /** Stand in for inference while retaining the real scoped gate, host writer and branch commits. */
  private observeDrafts(t: TestContext) {
    const { task, workspace } = this.fixture;
    this.probe = probeFixture(task, t, 'service');
    const { observed, binding } = this.probe;
    t.mock.method(
      task,
      'activate',
      (agent: Agent, selection: ActivitySelection, input: TaskContext, signal: AbortSignal) =>
        agent.activate(
          {
            capture: task.capture,
            selection,
            task: { ...input, goal: task.goal, worktree: workspace, evidence: [] },
          },
          async () => {
            const evidence = (input.assignment as { runnerAvailability?: unknown })
              .runnerAvailability;
            if (selection.component === 'service')
              assert.deepEqual(evidence, {
                ...observed,
                bindings: [binding],
                purpose: 'Provisioning only. Check results remain required.',
              });
            else assert.equal(evidence, undefined);
            return this.stewardDraft(selection, (input.milestone as { id: string }).id);
          },
          signal,
        ),
    );
  }

  /** Observe predecessor bytes from Git before the scoped owner prepares its proposal. */
  private stewardDraft(selection: ActivitySelection, assignment: string) {
    const { workspace, task, contract, dependent } = this.fixture;
    const owner = selection.component;
    const activation = owner + '-draft';
    this.calls.push(activation);
    if (owner === 'client')
      assert.equal(gitSource(workspace, 'HEAD', contract), '# service reviewed\n');
    task.note({
      nativeStarted: {
        ...selection,
        activation,
        assignment,
        revision: task.capture.source.revision,
        workspace: git(workspace, 'rev-parse', 'HEAD'),
      },
    });
    task.note({ nativeFinished: { activation } });
    return {
      purpose: 'Document the approved interface',
      consequences: [],
      implementation: [],
      changes: [
        { path: owner === 'service' ? contract : dependent, content: `# ${owner} reviewed\n` },
      ],
    };
  }
}

const serviceActivities = ['service/documentation', 'service/implementation', 'service/review'];
const clientActivities = ['client/documentation', 'client/implementation', 'client/review'];

test('Architect delivers exact approved guides directly through independent review', async (t) => {
  const scenario = new ArchitectureDeliveryScenario(t);
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'merged', JSON.stringify(outcome));
  assert.deepEqual(scenario.calls, ['assessment', 'independent-review', 'delivery']);
});

test('Architect resumes an approved checkpoint and completes delivery without reassessment', async (t) => {
  const scenario = new ArchitectureDeliveryScenario(t);
  const { fixture } = scenario;
  await fixture.approve();
  fixture.parent.note({ architectureDelivery: fixture.proposal.id });
  const result = await scenario.run({
    execution: fixture.parent.taskID,
    proposal: fixture.proposal.id,
    baseline: fixture.proposal.baseline,
    afterRun: fixture.parent.journal.run,
  });
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  assert.deepEqual(scenario.calls, ['independent-review', 'delivery']);
});

test('a failing Architect verification holds the approved delivery before independent review', async (t) => {
  const scenario = new ArchitectureDeliveryScenario(t, 1);
  const result = await scenario.run();
  assert.equal(result.kind, 'blocked', JSON.stringify(result));
  if (result.kind === 'blocked') assert.match(result.reason, /cat src\/service.txt.*exit 1/);
  assert.deepEqual(scenario.calls, ['assessment', 'architect-verification']);
});

test('the independent Reviewer receives an approved candidate only after Architect verification', async (t) => {
  const scenario = new ArchitectureDeliveryScenario(t, 0);
  assert.equal((await scenario.run()).kind, 'merged');
  assert.deepEqual(scenario.calls, [
    'assessment',
    'architect-verification',
    'independent-review',
    'delivery',
  ]);
});

test('each steward has its own human gate and commits before dependent activations', async (t) => {
  const scenario = new ArchitectureDeliveryScenario(t, undefined, true);
  const { workspace, proposal, contract, dependent } = scenario.fixture;
  const gates: string[] = [];
  const result = await scenario.run(undefined, async (_question, _signal, gate) => {
    assert(gate?.review && 'kind' in gate.review && gate.review.kind === 'architecture');
    gates.push(gate.review.id);
    const file = gates.length === 1 ? contract : dependent;
    assert.doesNotMatch(gitSource(workspace, 'HEAD', file), /reviewed/);
    return 'approve';
  });
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  assert.equal(new Set([proposal.id, ...gates]).size, 3);
  assert.equal(git(workspace, 'rev-list', '--count', `${proposal.baseline}..HEAD`), '3');
  assert.deepEqual(scenario.calls, [
    'assessment',
    'director',
    'service-draft',
    ...serviceActivities,
    'client-draft',
    ...clientActivities,
    'independent-review',
    'delivery',
  ]);
});

test('declining a steward batch preserves preceding commits and holds review', async (t) => {
  const scenario = new ArchitectureDeliveryScenario(t, undefined, true);
  const { workspace, proposal, contract, dependent } = scenario.fixture;
  const result = await scenario.run(undefined, async () =>
    scenario.calls.includes('client-draft') ? 'skip' : 'approve',
  );
  assert.equal(result.kind, 'blocked', JSON.stringify(result));
  assert.equal(git(workspace, 'rev-list', '--count', `${proposal.baseline}..HEAD`), '2');
  assert.equal(gitSource(workspace, 'HEAD', contract), '# service reviewed\n');
  assert.equal(gitSource(workspace, 'HEAD', dependent), '# client\n');
  assert(!scenario.calls.includes('independent-review'));
});

test('unreceipted index bytes cannot enter independent review even if the worktree is restored', async (t) => {
  const fixture = new AdoptionFixture(t);
  const path = join(fixture.workspace, fixture.contract);
  writeFileSync(path, 'unreceipted staged bytes');
  git(fixture.workspace, 'add', '--', fixture.contract);
  writeFileSync(path, gitSource(fixture.workspace, 'HEAD', fixture.contract));
  const { config } = fixture.task;
  const execution = new Execution(
    fixture.architecture,
    new Coordination(config.storage),
    config.storage,
  );
  await assert.rejects(
    execution.assemble(fixture.task, new AbortController().signal, true),
    /Unrecorded contents.*src\/contract.md/,
  );
  assert.equal(git(fixture.workspace, 'rev-parse', 'HEAD'), config.capture.source.revision);
});

test('a definitively rejected Architect issue can retry under the same parent identity', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { parent, task, proposal } = fixture;
  await fixture.approve();
  parent.note({ architectureDelivery: proposal.id });
  task.note({ issueIntent: parent.taskID });
  task.note({
    outcome: {
      kind: 'failed',
      reason:
        'Command failed: /usr/bin/gh issue create --title long instruction --body private\nGraphQL: Title is too long (maximum is 256 characters) (createIssue)\n',
    },
  });
  const search = t.mock.method(GitHub.prototype, 'findIssue', async () => undefined);
  t.mock.method(
    GitHub.prototype,
    'issue',
    async (body: string, id: string, goalID: string, title: string) => {
      assert.equal(id, parent.taskID);
      assert.equal(goalID, parent.goalID);
      assert.equal(title, proposal.purpose);
      assert.match(body, /Checkpoint the approved architecture/);
      assert(proposal.files.every(({ path }) => body.includes(path)));
      return '10';
    },
  );
  assert.equal(await track(task, new AbortController().signal), '10');
  assert.equal(search.mock.callCount(), 1);
});
