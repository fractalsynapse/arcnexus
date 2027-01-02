import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { GitHub, type RenderedRecord } from '../../../collaboration/src/index.js';
import { textDigest } from '../../../foundation/src/index.js';
import { activities, track, type Plan, type Rejection } from '../../../direction/src/index.js';
import { Workflow, type WorkflowServices } from '../../../workflow/src/index.js';
import {
  Execution,
  hostTask,
  requireActivityVerification,
  type HostTask,
} from '../../../execution/src/index.js';
import { RecoveryProject } from '../../../execution/tests/fixtures/recovery-project.js';
import { verify } from '../../../verification/src/index.js';
import { integrate, resume, type HostedGitDelivery } from '../../src/index.js';
import { assertExecutedChecks } from './recovery-evidence.js';
import type { CheckResult } from '../../../execution/src/check.js';
import { fixtureReceipt, fixtureStagingLease } from './staging-lease.js';

export const answer = '  Preserve the original requirement.\n\nKeep café and trailing spaces.  \n';
export const continuationQuestion = 'Which newly captured requirement governs this continuation?';
export const continuationAnswer =
  '  Use the newly captured ownership.\n\nRetain original café requirements.  \n';
export const checked = 'secured checked bytes café\nsecond line\n';
export const criterion = {
  id: 'continuity',
  description: 'Preserve checked bytes and exact answers',
};

const signal = new AbortController().signal;
const goal = 'Recover one prepared task after staging moves';

/** Exercise real admission, preparation, activation, SQLite and Git with controlled publication. */
export class PreparedRecoveryFixture extends RecoveryProject {
  readonly tasks: HostTask[] = [];
  private readonly retainedArtifacts = new Set<string>();
  readonly observed: Array<ReturnType<HostTask['observations']>> = [];
  readonly prompts: string[] = [];
  readonly checkpoints: string[] = [];
  readonly provider = new GitHub('https://github.com/example/round-consumption.git', signal);
  readonly reviews: unknown[] = [];
  issues = 0;
  issueBody?: string;
  readonly progressComments: RenderedRecord[] = [];
  plans = 0;
  private head?: string;
  private interrupted = false;
  interruptNext = false;
  hostedPublication?: Promise<HostedGitDelivery>;
  withIntegrationLease?: HostTask['journal']['withStagingIntegration'];
  repairFailedCheck = false;
  stagingSteward?: (task: HostTask) => void;
  stagingInitialEdit?: (task: HostTask) => void;
  readonly stagingFindings: Rejection[][] = [];
  recoveryContinuation?: 'replay' | 'question';

  /** Commit explicit tools and ownership and bind an executable deterministic provider. */
  constructor(
    private readonly context: TestContext,
    verifyOwner: boolean | 'staging' = false,
  ) {
    super(context);
    this.configure({
      script: readFileSync(new URL('./recovery-check.js', import.meta.url), 'utf8'),
      owner: verifyOwner,
    });
    this.mockProvider();
  }

  /** Reopen production services against the same durable project identity. */
  run() {
    const execution = this.localExecution();
    const agent = new Agent(this.architecture);
    return new Workflow({
      execution: this.execution(execution),
      direction: this.direction(),
      agent: {
        execute: async (session, milestone) => {
          const task = hostTask(session);
          if (milestone.id.startsWith('correct-staging-')) {
            this.stagingSteward?.(task);
            return { kind: 'completed', evidence: [] };
          }
          if (milestone.id === 'correct-required-check') this.correctBaseline(task);
          if (!this.interrupted) this.stagingInitialEdit?.(task);
          return this.activate(task, agent);
        },
      },
      ...this.gates(),
    })
      .run({ directory: this.root, goal }, this.observer(), signal)
      .then((outcome) => {
        this.retainArtifacts();
        return outcome;
      });
  }

  /** Preserve the accepted plan and append only accountable correction after rejection. */
  private direction(): WorkflowServices['direction'] {
    return {
      track,
      plan: async (session) => {
        this.plans += 1;
        const report = hostTask(session).store(
          'recovery-report.md',
          'Evidence for the original accepted requirement.',
        );
        return { kind: 'plan', plan: recoveryPlan(report) };
      },
      revise: async (_session, plan, feedback) => {
        assert(plan && feedback.kind === 'rejection');
        const id = this.correctionId(feedback.findings);
        const correction = { ...plan.milestones[0]!, id };
        return { kind: 'plan', plan: { ...plan, milestones: [...plan.milestones, correction] } };
      },
    };
  }

  /** Confirm the runtime routes the repair only to the fixture's accountable steward. */
  private correctionId(findings: readonly Rejection[]) {
    if (this.stagingSteward) {
      assert(
        findings.length &&
          findings.every(
            (finding) => finding.owner === 'work' && finding.criterion === criterion.id,
          ),
      );
      this.stagingFindings.push([...findings]);
      return 'correct-staging-' + this.stagingFindings.length;
    }
    assert(this.repairFailedCheck);
    return 'correct-required-check';
  }

  /** Change checked bytes through the same editable boundary used by the real steward. */
  repairCheckedFile(task: HostTask, content: string, path = 'checked.txt') {
    const before = readFileSync(join(task.worktree!, path), 'utf8');
    task.edits('work', 'implementation', [{ path, expected: textDigest(before), content }]);
  }

  /** Retain each native source artifact once in the enclosing check log before temporary cleanup. */
  private retainArtifacts() {
    for (const task of this.tasks) {
      for (const path of task.evidence) {
        if (this.retainedArtifacts.has(path) || path.endsWith('run-timeline.jsonl')) continue;
        this.retainedArtifacts.add(path);
        const text = readFileSync(path, 'utf8');
        this.context.diagnostic(
          JSON.stringify({
            controlledRecoveryArtifact: { path, sha256: textDigest(text), text },
          }),
        );
      }
    }
  }

  /** Supply the actual foreground answer handler that Workflow binds to each admitted session. */
  private observer() {
    return {
      progress() {},
      answer: async (question: string) => {
        assert.doesNotMatch(question, /review or skip|reviewed changes in/i);
        this.prompts.push(question);
        return question === continuationQuestion ? continuationAnswer : answer;
      },
    };
  }

  /** Simulate an independent sibling landing implementation without changing guide authority. */
  advanceImplementation(path = 'staging.txt', content = 'independent staging contribution\n') {
    this.write(path, content);
    this.git('add', path);
    this.git('commit', '-m', 'Advance staging implementation');
    return this.git('rev-parse', 'HEAD');
  }

  /** Preserve production admission and preparation while isolating hosted transport. */
  private execution(execution: Execution): WorkflowServices['execution'] {
    return {
      admit: async (input, cancellation) => {
        const task = await execution.admit(input, cancellation);
        assert(!('kind' in task), JSON.stringify(task));
        const admitted = hostTask(task);
        this.observeTask(admitted);
        return admitted;
      },
      prepare: (task, issue, cancellation) => execution.prepare(task, issue, cancellation),
      refreshStaging: (task, expected, observed, cancellation) =>
        execution.refreshStaging(task, expected, observed, cancellation),
      checkpoint: (task, activity, cancellation) =>
        execution.checkpoint(task, activity, cancellation),
      recheckCompleted: (task, milestone, activity, cancellation) =>
        execution.recheckCompleted(task, milestone, activity, cancellation),
      assemble: (task, cancellation) => execution.assemble(task, cancellation),
    };
  }

  /** Capture durable task state and substitute only external reviewer and integration holders. */
  private observeTask(admitted: HostTask) {
    this.tasks.push(admitted);
    const close = admitted.close.bind(admitted);
    this.context.mock.method(admitted, 'close', () => {
      this.observed.push(admitted.observations());
      close();
    });
    this.context.mock.method(admitted, 'provider', () => this.provider);
    if (this.withIntegrationLease) {
      this.context.mock.getter(admitted.journal, 'parallelPublication', () => true);
      this.context.mock.getter(admitted.journal, 'stagingReceipt', () => fixtureReceipt);
      this.context.mock.method(
        admitted.journal,
        'withStagingIntegration',
        this.withIntegrationLease,
      );
    }
    this.controlReviewer(admitted);
  }

  /** Repair the accountable input through checked editing before Workflow checkpoints it. */
  private correctBaseline(task: HostTask) {
    const baseline = readFileSync(join(task.worktree!, 'baseline'), 'utf8');
    task.edits('work', 'implementation', [
      { path: 'baseline', expected: textDigest(baseline), content: 'durable evidence\n' },
    ]);
  }

  /** Replace only the external review response, retaining the real identity and citation validators. */
  private controlReviewer(task: HostTask) {
    const activate = task.activate.bind(task);
    this.context.mock.method(
      task,
      'activate',
      async (...[agent, selection, data, cancellation]: Parameters<HostTask['activate']>) => {
        if (selection.component !== 'reviewer')
          return activate(agent, selection, data, cancellation);
        this.reviews.push(structuredClone(data));
        return this.reviewReply(task, data);
      },
    );
  }

  /** Observe the exact passing checklist at the independent Reviewer boundary. */
  private reviewReply(task: HostTask, data: Parameters<HostTask['activate']>[2]) {
    const assignment = data.assignment as {
      accepted: Record<string, unknown>;
      checks: CheckResult[];
    };
    assertExecutedChecks(task, assignment.checks);
    assert(assignment.checks.every(({ status }) => status === 0));
    return {
      ...assignment.accepted,
      feedback: 'Retain guarded checkpoint recovery.',
      kind: 'accepted',
      criteria: [criterion.id],
      commitMessage: {
        subject: 'Preserve checked work across Retry',
        body: 'Retain checked.txt so Retry can continue from the confirmed checkpoint. Repository tests passed.\n\nThe test report records 1045 passes and 110 skips. Hosted checks remain delivery gates.',
      },
      evidence: task.evidence,
    };
  }

  /** Interrupt after the answer is durable but before activity completion is acknowledged. */
  private async activate(task: HostTask, agent: Agent) {
    const result = await task.activate(
      agent,
      { component: 'work', activity: 'implementation' },
      {
        assignment: {
          instructions: 'Continue the original checked contribution',
          recoveryContinuation: this.recoveryContinuation,
        },
        milestone: { id: 'recover' },
        acceptance: [criterion],
        evidence: [],
      },
      signal,
    );
    this.observed.push(task.observations());
    if (!this.interrupted || this.interruptNext) {
      this.interrupted = true;
      this.interruptNext = false;
      throw new Error('Interrupted after checked receipt and verbatim answer');
    }
    assert.deepEqual(result, { kind: 'completed', edits: [], checks: [] });
    await requireActivityVerification(
      task,
      { component: 'work', activity: 'implementation' },
      signal,
    );
    return { kind: 'completed' as const, evidence: [] };
  }

  /** Run production checks and independent assessment before the actual Delivery service. */
  private gates(): Pick<WorkflowServices, 'verification' | 'delivery'> {
    return {
      verification: {
        assess: (session, plan, candidate, cancellation) =>
          verify(new Agent(this.architecture), session, plan, candidate, cancellation),
      },
      delivery: {
        integrate: async (session, candidate, verdict, signal) =>
          integrate(session, candidate, verdict, signal, await this.hostedPublication),
        resume: async (session, signal, progress) =>
          resume(session, signal, progress, await this.hostedPublication),
      },
    };
  }

  /** Model external GitHub facts, retaining one issue and the secured remote head. */
  private mockProvider() {
    const mock = this.context.mock;
    mock.method(this.provider, 'publication', async () => undefined);
    mock.method(this.provider, 'findIssue', async () => undefined);
    mock.method(this.provider, 'issue', async (body: string) => {
      this.issueBody = body;
      this.issues += 1;
      return '7';
    });
    mock.method(this.provider, 'workComment', async (_issue: string, record: RenderedRecord) => {
      this.progressComments.push(record);
    });
    mock.method(this.provider, 'verifyIssue', async (issue: string) => assert.equal(issue, '7'));
    mock.method(this.provider, 'remoteHead', async (branch: string) =>
      branch === 'staging' ? this.git('rev-parse', 'HEAD') : this.head,
    );
    mock.method(this.provider, 'push', async (_: string, branch: string, head: string) => {
      assert.equal(branch, '7-task');
      this.checkpoints.push(head);
      this.head = head;
    });
  }
}

/** Preserve original requirements and the real ordered plan shape through every retry. */
function recoveryPlan(report: string): Plan {
  return {
    focus: {
      purpose: goal,
      objectives: ['Keep the original requirement'],
      constraints: ['Retain the original issue and acceptance'],
    },
    milestones: [
      {
        id: 'recover',
        owner: 'work',
        criteria: [{ ...criterion, description: criterion.description + '. See ' + report + '.' }],
        steps: activities.map((activity) => ({
          activity,
          ...(activity === 'implementation'
            ? {
                checklist: [
                  { id: 'recover', criteria: [criterion.id], expected: criterion.description },
                ],
              }
            : { checklist: [], inapplicable: 'Outside this Execution regression' }),
        })),
      },
    ],
  };
}

/** Secure actual checked bytes and a human answer before starting final publication. */
export async function prepared(fixture: PreparedRecoveryFixture) {
  const result = await fixture.run();
  assert.equal(result.kind, 'failed');
  assert.match(result.reason, /Interrupted after checked receipt and verbatim answer/);
  const task = fixture.tasks[0]!;
  const history = fixture.observed.at(-1)!;
  assert.equal(fixture.git('show', '7-task:checked.txt') + '\n', checked);
  assert(history.some((event) => JSON.stringify(event).includes(answer.replace(/\n/g, '\\n'))));
  return { task: task.taskID, history, checkpoint: fixture.git('rev-parse', '7-task') };
}

/** Track guarded merge markers while using the native execution and recovery path. */
export function withIntegrationLease(fixture: PreparedRecoveryFixture) {
  const lease = fixtureStagingLease({ task: () => fixture.tasks.at(-1)!.taskID });
  fixture.withIntegrationLease = lease.withLease;
  return lease.state;
}
