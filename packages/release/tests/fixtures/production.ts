import { fixtureBash, mapping } from '../../../architecture/tests/fixtures/activity.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { Context } from 'cordis';
import { stringify } from 'yaml';
import { Architecture } from '../../../architecture/src/index.js';
import { boundBranchHead } from '../../../collaboration/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { Execution } from '../../../execution/src/index.js';
import { readGit } from '../../../foundation/src/index.js';
import { Workflow } from '../../../workflow/src/index.js';
import { productionReleasePlugin, type ProductionObservation } from '../../src/index.js';

export const readiness = 'diff -s -u passing readiness';

/** Keep production evidence deterministic while using actual Git, Host and Cordis boundaries. */
export class ProductionFixture {
  readonly goal = 'Keep the exact operator goal and its evidence.';
  readonly admissions: string[] = [];
  readonly priorities: string[] = [];
  readonly root = mkdtempSync(join(tmpdir(), 'release-observation-'));
  readonly directory = join(this.root, 'project');
  readonly storage = join(this.root, 'state');
  readonly repository = join(this.root, 'fixture.git');
  readonly remote = 'file://' + this.repository;
  readonly authority: string;
  private readonly observed = new Map<string, ProductionObservation>();
  private directionFailure?: string;
  private readonly context = new Context();
  private readonly ready: Promise<unknown>;

  /** Provision a temporary repository and the real Workflow admission with a controlled Director. */
  constructor(t: TestContext, native = false) {
    t.after(() => rmSync(this.root, { recursive: true, force: true }));
    mkdirSync(this.directory);
    readGit(this.root, 'init', '--bare', this.repository);
    this.git('init', '-b', 'staging');
    this.git('config', 'user.name', 'Release fixture');
    this.git('config', 'user.email', 'fixture@example.invalid');
    this.git('remote', 'add', 'origin', this.remote);
    this.configure(native);
    this.authority = this.commit('staging', 'passing');
    this.git('push', 'origin', 'HEAD:refs/heads/staging');
    this.observeCommit('first', undefined, 'failed');
    this.observeCommit('unrelated', undefined, 'passed');
    this.observeCommit('corrective', 'first', 'passed');
    this.git('switch', 'staging');

    this.ready = this.installServices();
  }

  /** Run the actual task admission with a controlled Director and no production effects. */
  private workflow(execution: Execution) {
    return new Workflow({
      execution,
      direction: {
        plan: async (task) => {
          this.admissions.push(task.goal);
          const failure = this.directionFailure;
          this.directionFailure = undefined;
          if (failure) throw new Error(failure);
          for (const event of task.history?.() ?? [])
            if ('taskPriority' in event) this.priorities.push(event.taskPriority);
          return {
            kind: 'question',
            question: 'Which recovery evidence is available?',
            evidence: [],
          };
        },
        revise: async () => assert.fail('Unexpected Direction revision'),
      },
      agent: { execute: async () => assert.fail('Fixture pauses in Direction before editing') },
      verification: { assess: async () => assert.fail('Fixture never reaches independent review') },
      delivery: { integrate: async () => assert.fail('Fixture cannot publish') },
    });
  }

  /** Mount the same Cordis Release entry against the disposable provider and protected branch. */
  private installServices() {
    const execution = new Execution(
      new Architecture(),
      new Coordination(this.storage),
      this.storage,
      { image: 'fixture', base: 'test' },
    );
    const workflow = this.workflow(execution);
    this.context.provide('execution', execution);
    this.context.provide('workflow', workflow);
    return Promise.resolve(
      this.context.use(
        productionReleasePlugin({
          directory: this.directory,
          remote: this.remote,
          target: 'main',
          provider: {
            observe: async (id) => this.observed.get(id),
            head: () => boundBranchHead({ directory: this.directory, remote: this.remote }, 'main'),
          },
        }),
      ),
    );
  }

  /** Point the trusted provider at the exact externally observed merge. */
  async observe(id: string) {
    await this.ready;
    const commit = this.observed.get(id)?.commit;
    if (commit) this.git('push', 'origin', commit + ':refs/heads/main');
    return this.context.productionRelease.observe(id, new AbortController().signal);
  }

  /** Retry keeps the current observed production head independent of the former release. */
  async retry(id: string) {
    await this.ready;
    return this.context.productionRelease.retry(id, new AbortController().signal);
  }

  /** Interrupt the next admitted child after the Host has recorded its execution. */
  failNextDirection(reason: string) {
    this.directionFailure = reason;
  }

  /** Supply alternate trusted readback evidence without altering a retained authorization. */
  change(id: string, update: (source: ProductionObservation) => ProductionObservation) {
    const current = this.observed.get(id);
    assert(current);
    this.observed.set(id, update(current));
    return current;
  }

  /** Simulate an unavailable provider while retaining what the Host already observed. */
  forgetReadback(id: string) {
    this.observed.delete(id);
  }

  /** Register the evidence a trusted provider would return for a separately authorized commit. */
  private observeCommit(id: string, corrects: string | undefined, status: 'passed' | 'failed') {
    const commit = this.commit(id, status === 'passed' ? 'passing' : 'failing');
    this.observed.set(id, {
      id,
      remote: this.remote,
      target: 'main',
      commit,
      authority: this.authority,
      maintainer: 'maintainer',
      authorization: 'approval/' + id,
      mergeEvidence: 'source/' + commit,
      goal: this.goal,
      corrects,
      requiredDeliverables: [{ id: 'web', checks: ['health'] }],
      deliverables: [
        {
          id: 'web',
          commit,
          identity: 'deployment/' + id,
          evidence: 'deployment-evidence/' + id,
          checks: [{ id: 'health', status, subject: 'deployment/' + id, evidence: 'health/' + id }],
        },
      ],
    });
  }

  /** Prepare the exact source evidence on the disposable staging and production histories. */
  private commit(name: string, bytes: string) {
    this.write('readiness', bytes);
    this.git('add', '--', '.');
    this.git('commit', '--allow-empty', '-qm', name);
    const commit = this.git('rev-parse', 'HEAD');
    if (name !== 'staging' && this.git('branch', '--show-current') === 'staging') {
      this.git('branch', 'main', commit);
      this.git('reset', '--hard', this.authority);
      this.git('switch', 'main');
    }
    return commit;
  }

  /** Write fixture-specific catalog and source bytes without touching shared state. */
  private write(path: string, data: unknown) {
    const file = join(this.directory, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof data === 'string' ? data : stringify(data));
  }

  /** Configure the smallest committed production policy that can drive native checks. */
  private configure(native: boolean) {
    this.write('registry.yaml', { contracts: [] });
    this.write('plan.md', '# Plan');
    this.write('passing', 'passing');
    this.write('.git/bindings.yaml', { schemaVersion: 1, tools: { codex: '/usr/bin/true' } });
    this.write('.arc/architecture/project.yaml', {
      id: 'fixture',
      remote: this.remote,
      contractRegistry: 'registry.yaml',
      planTemplate: 'plan.md',
      bindings: '.git/bindings.yaml',
      director: { component: 'work', activity: 'planning' },
      council: [{ component: 'work', activity: 'review' }],
      delivery: { baseBranch: 'staging', protectedBranch: 'main', requiredGates: [] },
      checks: {
        environment: 'host',
        acceptance: [readiness],
        ...(native && { production: [readiness] }),
      },
      capabilities: {
        environments: { host: { bash: fixtureBash(), commands: ['diff'], scripts: [] } },
        resources: [],
        groups: {},
      },
    });
    this.incidentActivities();
  }

  /** Admit fresh incident work under a declared owner sequence and separate project actors. */
  private incidentActivities() {
    const activity = {
      role: 'work',
      profile: 'work',
      instructions: 'Keep the original incident acceptance.',
      ...mapping,
      standards: [],
    };
    this.write('.arc/architecture/components/work.yaml', {
      id: 'work',
      purpose: 'Own the fixture',
      owns: ['passing', 'readiness', '.arc', 'plan.md', 'registry.yaml'],
      activityFlow: { sequence: ['implementation'], requested: [] },
      activities: { planning: activity, implementation: activity, review: activity },
    });
    this.write('.arc/architecture/roles/work.yaml', { id: 'work', instructions: [] });
    this.write('.arc/architecture/execution-profiles/work.yaml', {
      id: 'work',
      model: 'gpt-6.2-sol',
      reasoning: 'medium',
      webSearch: 'disabled',
    });
  }

  /** Read or update only the disposable fixture repository. */
  private git(...args: string[]) {
    return readGit(this.directory, ...args).trim();
  }
}
