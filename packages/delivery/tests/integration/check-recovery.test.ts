import { AgentActivityHold } from '../../../agent/src/index.js';
import {
  requestActivity,
  requestAuthority,
  stagePolicy,
} from '../../../architecture/tests/fixtures/request-authority.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import type { Architecture, Capture } from '../../../architecture/src/index.js';
import { GitHubCheckFailure, type GitHub } from '../../../collaboration/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import {
  editFingerprint,
  Execution,
  HostTask,
  saveCheckpoint,
} from '../../../execution/src/index.js';
import {
  gitDeliveryPlugin,
  integrate,
  resume,
  PublicationCheckFailure,
  StagingCheckFailure,
  type HostedGitDelivery,
} from '../../src/index.js';
import { verificationIdentity, type Candidate } from '../../../verification/src/index.js';
import { activities, type Plan } from '../../../direction/src/index.js';
import { ProtectedChecks } from '../../src/protected-checks.js';
import { fixtureReceipt, fixtureStagingLease } from '../fixtures/staging-lease.js';

export const suite = { owner: 'delivery', level: 'integration', tags: ['regression'] } as const;
const remote = 'https://github.com/example/check-recovery.git';
const log = '\nComplete hosted check log\n  assertion failure\nfinal conclusion\n\n';

/** Own actual Git/SQLite assembly and replace only the external provider operations. */
class CheckScenario {
  readonly directory = mkdtempSync(join(tmpdir(), 'delivery-check-recovery-'));
  readonly root = join(this.directory, 'project');
  readonly storage = join(this.directory, 'state');
  readonly coordination = new Coordination(this.storage);
  readonly signal = new AbortController().signal;
  readonly base: string;
  head: string;
  authority: string;
  task: HostTask;
  readonly publisher = isolatedPublisher();
  failed = true;
  merged = 0;
  opened = 0;
  replacement?: string | null;

  /** Commit a real accepted branch while keeping all tests away from hosted GitHub. */
  constructor(private readonly t: TestContext) {
    mkdirSync(this.root);
    this.base = this.repository();
    this.authority = this.base;
    this.head = this.base;
    this.task = this.admit();
    const path = 'baseline';
    const expected = editFingerprint(this.root, this.task.capture, 'work', path);
    this.task.edits('work', 'implementation', [{ path, expected, content: 'candidate\n' }]);
    const checkpoint = saveCheckpoint(this.task);
    assert(checkpoint);
    this.head = checkpoint.head;
    t.after(() => {
      this.task.close();
      rmSync(this.directory, { recursive: true, force: true });
    });
  }

  /** Establish a changed candidate and a distinct retained staging parent. */
  private repository() {
    this.git('init', '-b', 'staging');
    this.git('config', 'user.name', 'Fixture');
    this.git('config', 'user.email', 'fixture@example.invalid');
    writeFileSync(join(this.root, 'baseline'), 'original\n');
    writeFileSync(
      join(this.root, 'probe.cjs'),
      "console.log('bwrap: fixture diagnostic'); process.exit(17)",
    );
    this.git('add', '.');
    this.git('commit', '-m', 'baseline');
    const base = this.git('rev-parse', 'HEAD');
    this.git('checkout', '-b', '7-task');
    return base;
  }

  /** Model independent review with no native checks before the simulated provider failure. */
  private capture() {
    const capture = requestAuthority(
      {
        id: 'work',
        owns: ['baseline', 'fresh', 'probe.cjs'],
        activityFlow: { sequence: ['implementation'], requested: [] },
        activities: { implementation: { ...requestActivity, shell: { commands: ['arc-edit'] } } },
      },
      {},
    );
    return {
      ...capture,
      source: { ...capture.source, root: this.root, revision: this.authority, remote },
      project: {
        ...capture.project,
        remote,
        delivery: { baseBranch: 'staging', protectedBranch: 'main', requiredGates: [] },
      },
    };
  }

  /** Reopen the canonical journal with explicit captured authority and bound provider. */
  private admit() {
    const capture = this.capture();
    const journal = this.coordination.admit(remote, 'Deliver the fixture');
    assert('close' in journal);
    const task = new HostTask(
      {
        capture,
        common: join(this.root, '.git'),
        executable: '',
        base: 'staging',
        runtime: { image: 'fixture', base: 'test' },
        fresh: true,
        storage: this.storage,
      },
      'Deliver the fixture',
      journal,
    );
    task.worktree = this.root;
    task.branch = '7-task';
    task.issue = '7';
    this.t.mock.method(task, 'provider', () => this.provider() as unknown as GitHub);
    this.bindLease(journal);
    return task;
  }

  /** Make a missing or stale acceptance incapable of opening a dispatch marker. */
  private bindLease(journal: HostTask['journal']) {
    this.t.mock.getter(journal, 'parallelPublication', () => true);
    const lease = fixtureStagingLease({ prohibitDispatch: true });
    this.t.mock.method(journal, 'withStagingIntegration', lease.withLease);
  }

  /** Return an existing PR and make any accidental duplicate or merge observable. */
  private async remoteHead(branch: string) {
    if (branch === 'staging') return this.authority;
    const saved = this.task
      .observations<{ checkpoint?: { head: string } }>()
      .findLast((e) => e.checkpoint)?.checkpoint;
    if (this.replacement !== undefined && saved && saved.head !== this.head)
      return this.replacement ?? undefined;
    return this.head;
  }

  /** Observe review facts independently of branch publication and CI. */
  private provider() {
    return {
      publication: async () => ({
        url: 'pull/7',
        target: 'staging',
        state: 'open',
        head: this.head,
        commit: null,
      }),
      remoteHead: this.remoteHead.bind(this),
      verify: async () => {
        if (this.failed) throw this.failure();
      },
      stagingChecks: {
        policy: async () => [{ context: 'lint' }],
        verify: async () => {},
      },
      pull: async () => {
        this.opened++;
        throw new Error('Unexpected new PR');
      },
      push: async (_root: string, _branch: string, head: string) => {
        this.head = head;
      },
    };
  }

  /** Supply the full provider log and the earlier status from the same read. */
  private failure() {
    return new GitHubCheckFailure('pull/7', this.head, { conclusion: 'FAILURE' }, log, {
      repository: 'example/check-recovery',
      pr: 'pull/7',
      head: this.head,
      earlierChecks: [
        { phase: 'CI checks', checks: [{ context: 'lint', state: 'FAILURE' }], suites: [] },
      ],
    });
  }

  /** Consume the actual public Execution assembly record through Delivery. */
  async failPublication() {
    const execution = new Execution({} as Architecture, this.coordination, this.storage);
    const candidate = await execution.assemble(this.task, this.signal);
    const plan = publicationPlan();
    const verification = verificationIdentity(this.task, plan, candidate, []);
    this.task.record({ plan });
    this.task.note({ verification: { identity: verification, checks: [] } });
    const verdict = {
      kind: 'accepted' as const,
      verification,
      candidate: candidate.digest,
      criteria: ['behavior'],
      evidence: candidate.evidence,
    };
    this.task.note({ councilDecision: { members: this.task.capture.project.council, verdict } });
    this.task.record({ candidate, verdict });
    const publisher = await this.publisher;
    await assert.rejects(
      integrate(this.task, candidate, verdict, this.signal, publisher),
      (error) => {
        this.assertFailure(error, candidate);
        return true;
      },
    );
    return candidate;
  }

  /** Require the full provider body and immutable candidate identity in retained evidence. */
  private assertFailure(error: unknown, candidate: Candidate) {
    assert.ok(error instanceof PublicationCheckFailure, String(error));
    assert.equal(error.candidate, candidate.digest);
    assert.equal(readFileSync(error.evidence[0]!, 'utf8'), log);
    const observation = error.evidence[1];
    assert(observation, 'Delivery retains previous CI observations');
    const observed = JSON.parse(readFileSync(observation, 'utf8'));
    assert.equal(observed.head, this.head);
    assert.deepEqual(observed.earlierChecks, [
      { phase: 'CI checks', checks: [{ context: 'lint', state: 'FAILURE' }], suites: [] },
    ]);
    const finding = this.task
      .observations<{ publicationCheckFailure?: { head: string; evidence: string[] } }>()
      .findLast((event) => event.publicationCheckFailure)?.publicationCheckFailure;
    assert.equal(finding?.head, this.head);
    assert.deepEqual(finding?.evidence, error.evidence);
    assert.equal(this.git('rev-parse', 'HEAD'), this.head);
    assert.equal(this.git('status', '--porcelain'), '');
  }

  /** Retain the failed attempt and provide a fresh authority or branch before resuming. */
  reopen(change: 'base' | 'head') {
    this.task.note({
      baseRevision: this.base,
      checkpoint: { head: this.head, previous: '', parent: this.base },
      confirmed: this.head,
    });
    this.task.finish({ kind: 'failed', reason: 'Hosted check failed', evidence: [] });
    this.task.close();
    if (change === 'base') this.git('checkout', 'staging');
    writeFileSync(join(this.root, 'fresh'), change + '\n');
    this.git('add', '.');
    this.git('commit', '-m', 'Fresh ' + change);
    if (change === 'base') {
      this.authority = this.git('rev-parse', 'HEAD');
      this.git('checkout', '7-task');
    } else this.head = this.git('rev-parse', 'HEAD');
    this.failed = false;
    this.task = this.admit();
  }

  /** Execute fixture-only Git arguments and preserve each resulting identity. */
  git(...args: string[]) {
    return execFileSync('git', args, {
      cwd: this.root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }
}

for (const resumeFirst of [true, false])
  test(
    'an observed accepted open PR can reconstruct its checkpoint on advanced staging, resume=' +
      resumeFirst,
    async (t) => {
      const scenario = new CheckScenario(t);
      await scenario.failPublication();
      const checkpoint = scenario.head;
      scenario.reopen('base');
      if (resumeFirst)
        assert.equal(
          await resume(scenario.task, scenario.signal, () => {}, await scenario.publisher),
          undefined,
        );
      scenario.task.worktree = undefined;
      scenario.git('checkout', 'staging');
      const execution = new Execution({} as Architecture, scenario.coordination, scenario.storage);
      await execution.prepare(scenario.task, '7', scenario.signal);
      assert.ok(scenario.task.worktree);
      assert.equal(readFileSync(join(scenario.task.worktree, 'baseline'), 'utf8'), 'candidate\n');
      assert.equal(readFileSync(join(scenario.task.worktree, 'fresh'), 'utf8'), 'base\n');
      const local = scenario.git('rev-parse', '7-task');
      assert.equal(scenario.head, checkpoint);
      assert.equal(scenario.git('merge-base', local, checkpoint), checkpoint);
      assert.equal(scenario.git('merge-base', local, scenario.authority), scenario.authority);
      assert.equal(scenario.opened, 0);
      assert.equal(scenario.merged, 0);
      scenario.task.cleanup();
    },
  );

test('Delivery retains complete CI diagnostics for the actual assembled candidate', async (t) => {
  const scenario = new CheckScenario(t);
  await scenario.failPublication();
  assert.equal(scenario.merged, 0);
  assert.equal(scenario.opened, 0);
});

test(
  'a native staging check can print Bubblewrap diagnostics and still report its confirmed exit',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const scenario = new CheckScenario(t);
    const checks = await selectNativeStagingCheck(t, scenario);
    await assert.rejects(checks.verify('pull/7', scenario.head), (error) => {
      assert(error instanceof StagingCheckFailure);
      assert.equal(error.checks[0]?.status, 17);
      assert.match(readFileSync(error.checks[0]!.log, 'utf8'), /^bwrap: fixture diagnostic/m);
      assert.equal(error.commit, scenario.head);
      return true;
    });
  },
);

/** Exercise a real confined command using the exact confirmed-landing evidence gate. */
async function selectNativeStagingCheck(t: TestContext, scenario: CheckScenario) {
  const { task, base: parent, head, signal } = scenario;
  const target = 'staging';
  const candidate = scenario.git('rev-parse', 'HEAD^{tree}');
  task.config.capture = task.capture = nativeStagingAuthority(task.capture);
  const checks = await ProtectedChecks.prepare(
    task,
    { target, parent, candidate, head, issue: '7', branch: '7-task' },
    signal,
    {
      verifyCandidate: async () => {},
      staging: { policy: async () => [], verify: async () => {} },
    },
  );
  const lease = fixtureStagingLease({ task: () => task.taskID });
  await lease.withLease(async (writer) => {
    await writer.begin();
    await writer.confirmed({
      ...checks.proof('pull/7'),
      target,
      parent,
      tree: candidate,
      commit: head,
    });
  });
  t.mock.getter(task.journal, 'stagingReceipt', () => fixtureReceipt);
  t.mock.method(task.journal, 'withStagingIntegration', lease.withLease);
  return checks;
}

/** Distinguish a real child exit from a launcher diagnostic with the same text. */
function nativeStagingAuthority(capture: Capture): Capture {
  const { inspectChecks, checks } = stagePolicy({ acceptance: [], staging: ['node probe.cjs'] });
  return { ...capture, inspectChecks, project: { ...capture.project, checks } };
}

for (const change of ['base', 'head'] as const) {
  test(`an observed unmerged ${change} change cannot reuse prior publication approval`, async (t) => {
    const scenario = new CheckScenario(t);
    await scenario.failPublication();
    scenario.reopen(change);
    if (change === 'base')
      assert.equal(
        await resume(scenario.task, scenario.signal, () => {}, await scenario.publisher),
        undefined,
      );
    else
      await assert.rejects(
        resume(scenario.task, scenario.signal, () => {}, await scenario.publisher),
        /match the retained candidate/,
      );
    assert.equal(scenario.merged, 0);
    assert.equal(scenario.opened, 0);
  });
}

async function isolatedPublisher(): Promise<HostedGitDelivery> {
  const context = new Context();
  const refused = async () => {
    throw new Error('A failed candidate must never dispatch');
  };
  context.provide('gitRepository', {
    prepare: refused,
    publish: refused,
    observesLanding: refused,
    remoteHead: refused,
  });
  await context.use(gitDeliveryPlugin);
  return { git: context.gitDelivery, dispatch: refused };
}

/** Supply the explicit accepted plan used by the journaled verification identity. */
function publicationPlan(): Plan {
  return {
    focus: { purpose: 'Deliver the fixture', objectives: [], constraints: [] },
    milestones: [
      {
        id: 'delivery',
        owner: 'work',
        criteria: [
          { id: 'behavior', description: 'Preserve diagnostics and retained publication' },
        ],
        steps: activities.map((activity) => ({
          activity,
          checklist: [],
          inapplicable: 'Controlled publication fixture',
        })),
      },
    ],
  };
}

for (const missing of [true, false])
  test('recovery retains a changed review branch, missing=' + missing, async (t) => {
    const scenario = new CheckScenario(t);
    await scenario.failPublication();
    scenario.reopen('base');
    scenario.task.worktree = undefined;
    scenario.git('checkout', 'staging');
    scenario.replacement = missing ? null : scenario.authority;
    const execution = new Execution({} as Architecture, scenario.coordination, scenario.storage);
    await assert.rejects(
      execution.prepare(scenario.task, '7', scenario.signal),
      (error: unknown) => {
        assert(error instanceof AgentActivityHold);
        assert(error.evidence.length);
        assert.deepEqual(JSON.parse(readFileSync(error.evidence[0]!, 'utf8')), {
          branch: '7-task',
          expected: scenario.head,
          observed: scenario.replacement,
        });
        return true;
      },
    );
  });
