import { stagePolicy } from '../../../architecture/tests/fixtures/request-authority.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture, type Capture } from '../../../architecture/src/index.js';
import { Coordination, Journal } from '../../../coordination/src/index.js';
import type { Plan } from '../../../direction/src/index.js';
import { HostTask } from '../../../execution/src/index.js';
import { verify } from '../../src/index.js';

const policy = stagePolicy({ acceptance: ['npm test'] });
export const suite = { owner: 'verification', level: 'integration', tags: ['regression'] } as const;

/** Keep real journal, check receipts and independent assessment while controlling external execution only. */
class ScopeVerification {
  private readonly root = mkdtempSync(join(tmpdir(), 'arcnexus-quality-verification-'));
  private readonly capture = {
    source: {
      root: join(this.root, 'project'),
      remote: 'https://github.com/example/project.git',
      revision: 'baseline',
    },
    project: {
      council: [{ component: 'auditor', activity: 'assessment', requiresResults: true }],
      checks: policy.checks,
    },
    components: {},
    inspectChecks: policy.inspectChecks,
  } as unknown as Capture;

  readonly task: HostTask;
  readonly candidate = { digest: 'candidate', evidence: [] };
  readonly plan = {
    focus: {},
    milestones: [
      {
        id: 'change',
        owner: 'service',
        criteria: [{ id: 'works', description: 'Required checks establish the candidate' }],
        steps: [],
      },
    ],
  } as unknown as Plan;

  /** Observe a zero process exit independently of whether its host-validated scope is valid. */
  constructor(context: TestContext, diagnostic?: string) {
    const root = this.root;
    const capture = this.capture;
    mkdirSync(capture.source.root);
    const journal = new Coordination(join(root, 'state')).admit(
      capture.source.remote,
      'Verify scope',
    );
    assert(journal instanceof Journal);
    this.task = new HostTask(
      {
        capture,
        common: '',
        executable: '',
        base: 'staging',
        fresh: true,
        storage: join(root, 'state'),
      },
      'Verify scope',
      journal,
    );
    context.after(() => {
      this.task.close();
      rmSync(root, { recursive: true, force: true });
    });
    this.control(context, diagnostic);
  }

  /** Preserve command status and actual evidence; the fake Reviewer deliberately accepts all engineering criteria. */
  private control(context: TestContext, diagnostic?: string) {
    context.mock.method(this.task, 'check', async (id: string) => {
      const log = this.task.store('check.log', diagnostic ?? 'Controlled valid scope');
      const result = {
        id,
        command: 'npm',
        args: ['test'],
        cwd: this.task.capture.source.root,
        durationMs: 0,
        log,
        status: 0,
        diagnostic,
      };
      this.task.note({ check: result });
      return result;
    });
    context.mock.method(
      this.task,
      'activate',
      async (...[, , data]: Parameters<HostTask['activate']>) => ({
        ...(data.assignment as { accepted: Record<string, unknown> }).accepted,
        feedback: 'Continue validating check scope.',
        criteria: ['works'],
        evidence: [...this.task.evidence],
      }),
    );
  }

  /** Exercise the public final gate, not a replicated predicate or a fake verifier. */
  run() {
    return verify(
      new Agent(new Architecture()),
      this.task,
      this.plan,
      this.candidate,
      new AbortController().signal,
    );
  }
}

test('independent acceptance cannot override a required check scope diagnostic at exit zero', async (context) => {
  const scenario = new ScopeVerification(
    context,
    'Quality ownership differs from captured authority',
  );
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'blocked');
  assert.match(
    outcome.kind === 'blocked' ? outcome.reason : '',
    /is unavailable: Quality ownership differs from captured authority/,
  );
});

test('valid passing check scope retains independent candidate acceptance', async (context) => {
  const scenario = new ScopeVerification(context);
  assert.equal((await scenario.run()).kind, 'accepted');
});

const specialties = ['safety', 'economy', 'quality', 'coverage', 'reuse'];

for (const rejection of [true, false]) {
  test(
    'VI-1 parallel council collects every verdict and waits for checks, rejection=' + rejection,
    async (t) => {
      const { fixture, task, entries, release } = parallelAssessment(t, rejection);
      let settled = false;
      const result = fixture.run().finally(() => {
        settled = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      const before = entries.slice();
      release();
      assert(!settled);
      const verdict = await result;
      assert.deepEqual(before, specialties);
      assert.equal(verdict.kind, rejection ? 'rejected' : 'accepted');
      if (verdict.kind === 'rejected') assert.equal(verdict.findings.length, 2);
      assert.equal(
        task.observations<{ councilAssessment?: unknown }>().filter((o) => o.councilAssessment)
          .length,
        specialties.length,
      );
    },
  );
}

function opinion(assignment: unknown, activity: string, path: string, reject: boolean) {
  const evidence = [path],
    feedback = 'Improve ' + activity + ' by documenting its constraints';
  const { accepted, rejected } = assignment as Record<string, object>;
  if (reject && ['coverage', 'reuse'].includes(activity))
    return {
      ...rejected,
      feedback,
      findings: [{ criterion: 'works', owner: 'service', reason: activity, evidence }],
    };
  return { ...accepted, feedback, criteria: ['works'], evidence };
}

function parallelAssessment(
  t: TestContext,
  rejection: boolean,
  needsResults?: string,
  failing = false,
) {
  const fixture = new ScopeVerification(t);
  const { task } = fixture;
  const council = specialties.map((activity) => ({ component: 'auditor', activity }));
  Object.assign(task.capture.project, { council });
  const evidence = task.store('proof', 'independent observations');
  const entries: string[] = [];
  const release = pauseCheck(t, task, failing);
  t.mock.method(
    task,
    'activate',
    async (...[, member, request]: Parameters<HostTask['activate']>) => {
      entries.push(member.activity);
      if (
        member.activity === needsResults &&
        (request.assignment as { inProgress?: string }).inProgress
      )
        return { kind: 'await-checks' };
      return opinion(request.assignment, member.activity, evidence, rejection);
    },
  );
  return { fixture, task, entries, release };
}

test('VI-1 only a reviewer requesting pending evidence resumes after the actual results', async (t) => {
  const { fixture, task, entries, release } = parallelAssessment(t, false, 'coverage');
  const waiting = fixture.run();
  await new Promise<void>((resolve) => setImmediate(resolve));
  release();
  assert.equal((await waiting).kind, 'accepted');
  assert.deepEqual(entries, [...specialties, 'coverage']);
  const events = task.observations<{
    councilAwaitingResults?: unknown;
    councilAssessment?: { pending: boolean };
  }>();
  assert.equal(events.filter((e) => e.councilAwaitingResults).length, 1);
  assert.equal(events.filter((e) => e.councilAssessment?.pending === false).length, 1);
});

test('VI-3a simultaneous command and review failures retain both sources for Direction', async (t) => {
  const { fixture, entries, release } = parallelAssessment(t, true, undefined, true);
  const waiting = fixture.run();
  release();
  const result = await waiting;
  assert.equal(result.kind, 'check-failed');
  assert.deepEqual(entries, specialties);
  assert(result.kind === 'check-failed' && result.findings?.length === 2);
});

function pauseCheck(t: TestContext, task: HostTask, failing: boolean) {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const check = task.check.bind(task);
  t.mock.method(task, 'check', async (...args: Parameters<HostTask['check']>) => {
    await pending;
    const actual = await check(...args);
    return failing ? { ...actual, status: 1 } : actual;
  });
  return release;
}
