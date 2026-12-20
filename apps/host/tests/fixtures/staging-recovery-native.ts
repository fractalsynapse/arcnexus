import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Context } from 'cordis';
import { parse, stringify } from 'yaml';
import { agentPlugin, type ActivationInput } from '../../../../packages/agent/src/index.js';
import { architecturePlugin } from '../../../../packages/architecture/src/index.js';
import {
  workCheckpointPath,
  stagingPublisherPath,
  gitPublicationResult,
} from '../../../../packages/collaboration/src/index.js';
import { commandsPlugin } from '../../../../packages/commands/src/index.js';
import {
  Coordination,
  type Journal,
  hostedProjectCoordination,
  missingStagingPolicy,
  WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import { HostTask } from '../../../../packages/execution/src/index.js';
import { textDigest } from '../../../../packages/foundation/src/index.js';
import { RoundConsumptionFixture } from '../../../../packages/execution/tests/fixtures/round-consumption.js';
import type { VerificationIdentity } from '../../../../packages/verification/src/index.js';
import { teamPlugin } from '../../../../packages/team/src/index.js';
import { gitStagingPublisherPlugin } from '../../../api/src/git-staging-publisher.js';
import { hostedHostPlugin, runHostedRequest } from '../../src/index.js';
import { fixture } from '../../../db/tests/fixtures/hosted-coordination.js';
import { commandClient, connectionString, gateway } from './hosted-workflow.js';

type Variant = 'clean' | 'protected' | 'moved' | 'binding' | 'prepared' | 'profile';
const goal = 'Preserve the previously checked contribution';
const issue = '17';
const branch = issue + '-task';
const criterion = { id: 'retained', description: goal };
const diagnostic = 'Observe the staging check policy: Error: ' + missingStagingPolicy;
const plan = {
  focus: { purpose: goal, objectives: [goal], constraints: ['Keep prior observations'] },
  milestones: [
    {
      id: 'work',
      owner: 'work',
      intent: goal,
      dependsOn: [],
      criteria: [criterion],
      steps: [
        {
          activity: 'implementation',
          checklist: [{ id: 'work', criteria: [criterion.id], expected: goal }],
        },
      ],
    },
  ],
};
const runtime = (value: string) => ({
  image: 'sha256:' + value.repeat(64),
  base: 'sha256:' + value.repeat(64),
});

/** Exercise the real receipt, Host checks and guarded publisher against synthetic Git refs. */
export async function nativeRecovery(t: TestContext, variant: Variant = 'clean') {
  const root = mkdtempSync(join(tmpdir(), 'arc-native-recovery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bare = join(root, 'remote.git');
  execFileSync('git', ['init', '--bare', bare], { stdio: 'ignore' });
  const remote = pathToFileURL(bare).href;
  const project = new RoundConsumptionFixture(t, remote);
  const { database, setup } = await fixture(t);
  const git = initializeGit(project, variant);
  const seed = new Coordination(project.storage).admit(remote, 'Initialize receipt store');
  assert(seed && 'record' in seed);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  await setup.cutover(project.storage, remote);
  const scenario = new NativeRecovery(t, project, bare, database, remote, git, variant);
  await scenario.run();
}

function initializeGit(project: RoundConsumptionFixture, variant: Variant) {
  project.git('config', '--unset', 'url.' + project.root + '.insteadOf');
  const prior = project.git('rev-parse', 'HEAD');
  project.git('push', 'origin', 'HEAD:refs/heads/staging', 'HEAD:refs/heads/main');
  project.git('switch', '-c', branch);
  writeFileSync(join(project.root, 'baseline'), 'retained contribution\n');
  project.git('commit', '-am', 'Checked checkpoint');
  const head = project.git('rev-parse', 'HEAD');
  const candidate = project.git('rev-parse', 'HEAD^{tree}');
  project.git('push', 'origin', branch);
  project.git('switch', 'staging');
  project.git('branch', '-D', branch);
  enableStagingChecks(project, variant === 'protected');
  if (variant === 'profile') {
    const path = join(project.root, '.arc/architecture/execution-profiles/work.yaml');
    const profile = parse(readFileSync(path, 'utf8')) as { reasoning: string };
    profile.reasoning = 'high';
    writeFileSync(path, stringify(profile));
  }
  project.git('commit', '-am', 'Approve the staging check policy');
  project.git('push', 'origin', 'staging');
  return { prior, head, candidate, revision: project.git('rev-parse', 'HEAD') };
}

/** Give staging its check only in the newly trusted fixture catalog. */
function enableStagingChecks(project: RoundConsumptionFixture, protectedPath: boolean) {
  const file = join(project.root, '.arc/architecture/project.yaml');
  const updated = parse(readFileSync(file, 'utf8')) as {
    checks: { staging?: string[] };
    capabilities: { environments: { host: { commands: string[] } } };
  };
  if (protectedPath) Object.assign(updated, { planTemplate: 'baseline' });
  if (!updated.checks.staging?.length) updated.capabilities.environments.host.commands.push('grep');
  updated.checks.staging = [
    updated.checks.staging?.length ? 'grep -q contribution baseline' : 'grep -q retained baseline',
  ];
  writeFileSync(file, stringify(updated));
}

/** Drive one retained receipt through its real hosted recovery path. */
class NativeRecovery {
  private readonly requests: WorkflowRequests;
  private readonly id = randomUUID();
  private reviews = 0;
  private dispatches = 0;

  /** Bind the isolated database, checkout and repository to the fixture run. */
  constructor(
    private readonly test: TestContext,
    private readonly project: RoundConsumptionFixture,
    private readonly bare: string,
    private readonly database: Awaited<ReturnType<typeof fixture>>['database'],
    private readonly remote: string,
    private readonly git: ReturnType<typeof initializeGit>,
    private readonly variant: Variant,
  ) {
    this.requests = new WorkflowRequests(database);
  }

  /** Queue Retry and replace the native Host under the same logical receipt. */
  async run() {
    const execution = await this.recordPrior();
    const deployment = { revision: this.git.revision, runtime: runtime('b') };
    const gatewayContext = await gateway(
      this.test,
      this.requests,
      this.remote,
      this.git.prior,
      async () => deployment.revision,
      deployment,
    );
    assert.equal(
      (await commandClient(gatewayContext.api)('/' + this.id + '/retry', 'POST')).status,
      202,
    );
    const owner = {
      ...deployment,
      remote: this.remote,
      worker: 'replacement',
      request: this.id,
      directory: this.project.root,
    };
    await this.runWorker(owner, execution);
  }

  /** Shift staging after queue when testing a stale approval, and verify no effect escapes the hold. */
  private async runWorker(owner: Parameters<typeof runHostedRequest>[2], execution: string) {
    this.moveAtCheckpoint();
    assert(owner.runtime);
    const context = await this.host({ ...owner, runtime: owner.runtime });
    await runHostedRequest(this.requests, context.commands, owner, new AbortController().signal);
    if (this.variant === 'clean') return this.verify(execution);
    if (this.variant === 'prepared') {
      const { api } = await gateway(
        this.test,
        this.requests,
        this.remote,
        this.git.prior,
        async () => this.project.git('rev-parse', 'staging'),
      );
      const response = await commandClient(api)('/' + this.id + '/retry', 'POST');
      assert.equal(response.status, 202, await response.clone().text());
      await runHostedRequest(this.requests, context.commands, owner, new AbortController().signal);
    }
    await this.verifyHold(execution);
    if (this.variant !== 'protected' && this.variant !== 'profile')
      await this.reauthorize(execution);
  }

  /** Simulate an upstream change at a durable boundary and restart after securing a base. */
  private moveAtCheckpoint() {
    const move = () => {
      enableStagingChecks(this.project, false);
      this.project.git('commit', '-am', 'Advance staging policy after Retry');
      this.project.git('push', 'origin', 'staging');
      this.project.git('checkout', '--detach', this.git.revision);
    };
    if (this.variant === 'moved') return move();
    const {
      variant,
      git: { revision },
    } = this;
    const original = HostTask.prototype.note;
    let moved = false;
    this.test.mock.method(
      HostTask.prototype,
      'note',
      function (this: HostTask, ...args: Parameters<HostTask['note']>) {
        original.apply(this, args);
        const [event] = args;
        if (moved) return;
        if (variant === 'binding' && 'stagingRecovery' in event) move();
        if (variant === 'prepared' && 'baseRevision' in event && event.baseRevision === revision) {
          moved = true;
          move();
          throw new Error('Worker interrupted after secured base');
        }
      },
    );
  }

  /** Exercise the replacement binding on the same receipt after staging moves. */
  private async reauthorize(execution: string) {
    const revision = this.project.git('rev-parse', 'staging');
    const { api } = await gateway(
      this.test,
      this.requests,
      this.remote,
      this.git.prior,
      async () => revision,
      { revision, runtime: runtime('c') },
    );
    const response = await commandClient(api)('/' + this.id + '/retry', 'POST');
    assert.equal(response.status, 202, await response.clone().text());
    assert.equal((await this.requests.loadAssignments(this.remote))[0]?.revision, revision);
    if (this.variant !== 'prepared') return;
    this.project.git('checkout', '--detach', revision);
    this.git.revision = revision;
    const owner = {
      revision,
      runtime: runtime('c'),
      remote: this.remote,
      worker: 'current',
      request: this.id,
      directory: this.project.root,
    };
    const context = await this.host(owner);
    await runHostedRequest(this.requests, context.commands, owner, new AbortController().signal);
    await this.verify(execution);
  }

  /** Preserve the pending issue and refuse all publication under an incompatible binding. */
  private async verifyHold(execution: string) {
    const receipt = await this.requests.read(this.caller(), this.id);
    const diagnostic = JSON.stringify(receipt.outcome);
    assert.equal(receipt.execution, execution);
    assert.match(
      diagnostic,
      this.variant === 'profile'
        ? /changed staging authority/
        : this.variant !== 'protected'
          ? /Staging moved after Retry/
          : /requires exact approval for retained protected path: baseline/,
    );
    assert.equal(this.dispatches, 0);
    assert.equal(this.reviews, 0);
    assert.match(
      this.project.git('ls-remote', 'origin', 'refs/heads/' + branch),
      new RegExp('^' + this.git.head),
    );
  }

  /** Seed an inactive hosted hold with the original accepted work. */
  private async recordPrior() {
    const { prior } = this.git;
    const owner = {
      remote: this.remote,
      revision: prior,
      request: this.id,
      worker: 'old',
      runtime: runtime('a'),
    };
    await this.requests.submit(this.caller(), this.id, { command: 'task_run', goal }, prior);
    assert(await this.requests.claim(owner));
    const journal = hostedProjectCoordination({
      project: this.remote,
      worker: owner.worker,
      request: this.id,
      connectionString: connectionString!,
    }).admit(this.remote, goal, true, 'hosted:' + this.id);
    assert(journal && 'record' in journal);
    try {
      this.recordCheckpoint(journal);
      await this.requests.bind(owner, this.id, journal.taskID);
      await this.requests.settle(owner, this.id, { kind: 'blocked', resume: 'staging' });
      return journal.taskID;
    } finally {
      journal.close();
    }
  }

  /** Retain checked writes and activity completion under the original authority. */
  private recordCheckpoint(journal: Journal) {
    const { prior, head, candidate } = this.git;
    const verification = {
      tree: candidate,
      base: prior,
      capture: prior,
      acceptance: 'retained',
      inputs: 'retained',
    };
    journal.record({ baseRevision: prior, issue, gitWork: { id: issue, task: journal.taskID } });
    journal.record({ plan, position: { completed: 1, activities: {} } });
    journal.record({ checkpoint: { head, parent: prior, previous: '' }, confirmed: head });
    journal.record({
      editIntent: [
        {
          path: 'baseline',
          before: textDigest('durable evidence\n'),
          after: textDigest('retained contribution\n'),
        },
      ],
      owner: 'work',
      authority: prior,
    });
    this.recordHeldPublication(journal, verification);
  }

  /** Bind the original assessment and missing-policy observation to the checked candidate. */
  private recordHeldPublication(journal: Journal, verification: VerificationIdentity) {
    const { prior, head, candidate } = this.git;
    journal.record({
      verification: { identity: verification, checks: [{ id: 'node --version', status: 0 }] },
    });
    journal.record({
      candidate: { digest: candidate },
      verdict: { kind: 'accepted', candidate, verification },
    });
    journal.record({
      publication: {
        target: 'staging',
        branch,
        issue,
        parent: prior,
        head,
        candidate,
        verification,
      },
    });
    journal.record({ publicationHold: { branch, head, candidate, requiredAction: diagnostic } });
    journal.finish({
      kind: 'blocked',
      resume: 'staging',
      reason: diagnostic,
      evidence: ['prior-evidence.log'],
    });
  }

  /** Compose the production Host and its independently controlled model boundary. */
  private async host(owner: { worker: string; runtime: ReturnType<typeof runtime> }) {
    const context = new Context();
    for (const plugin of [teamPlugin, architecturePlugin, agentPlugin]) await context.use(plugin);
    const { context: publisher, key } = await this.publisher();
    this.bindReviewer(context);
    await context.use(
      hostedHostPlugin(this.project.storage, this.hostBinding(publisher, key, owner)),
    );
    await context.use(commandsPlugin);
    return context;
  }

  /** Mount the real narrow publisher against the disposable bare repository. */
  private async publisher() {
    const context = new Context();
    const key = randomUUID();
    const tokenFile = join(this.project.directory, 'publisher-token');
    const config = join(this.project.directory, 'publisher.json');
    writeFileSync(tokenFile, key, { mode: 0o600 });
    writeFileSync(
      config,
      JSON.stringify({
        kind: 'bare',
        remote: this.remote,
        target: 'staging',
        directory: this.bare,
        workerTokenFile: tokenFile,
      }),
    );
    await context.use(gitStagingPublisherPlugin(config, this.database));
    return { context, key };
  }

  /** Send the Host's checked updates through the independently resolved publisher. */
  private hostBinding(
    context: Context,
    key: string,
    owner: { worker: string; runtime: ReturnType<typeof runtime> },
  ): Parameters<typeof hostedHostPlugin>[1] {
    const publish = (
      endpoint: (request: Request) => Response | Promise<Response>,
      path: string,
      value: object,
      signal: AbortSignal,
    ) => this.publish(endpoint, key, path, owner.worker, value, signal);
    return {
      project: this.remote,
      ...owner,
      request: this.id,
      connectionString: connectionString!,
      workCheckpoint: async (value, signal) => {
        await publish(context.gitWorkPublisherApi!, workCheckpointPath, value, signal);
      },
      stagingPublisher: async (value, signal) => {
        assert.equal(this.reviews, 1);
        this.dispatches++;
        return gitPublicationResult.parse(
          await publish(context.gitStagingPublisherApi!, stagingPublisherPath, value, signal),
        );
      },
    };
  }

  /** Return a controlled verdict only after the real rebased checks pass. */
  private bindReviewer(context: Context) {
    this.test.mock.method(context.agent, 'activate', async (input: ActivationInput) => {
      assert.equal(input.selection.component, 'reviewer');
      assert.equal(input.capture.source.revision, this.git.revision);
      const assignment = input.task.assignment as {
        candidate: string;
        verification: { base: string };
        checks: { status: number; log: string }[];
      };
      assert.equal(assignment.verification.base, this.git.revision);
      assert.notEqual(assignment.candidate, this.git.candidate);
      assert.deepEqual(
        assignment.checks.map(({ status }) => status),
        [0],
      );
      this.reviews++;
      return {
        kind: 'accepted',
        candidate: assignment.candidate,
        verification: assignment.verification,
        criteria: [criterion.id],
        evidence: assignment.checks.map(({ log }) => log),
      };
    });
  }

  /** Forward an actual scoped work or staging request through its internal route. */
  private async publish(
    endpoint: (request: Request) => Response | Promise<Response>,
    key: string,
    path: string,
    worker: string,
    value: object,
    signal: AbortSignal,
  ) {
    const response = await endpoint(
      new Request('http://fixture' + path, {
        method: 'POST',
        signal,
        headers: { Authorization: 'Bearer ' + key },
        body: JSON.stringify({ ...value, receipt: this.id, worker }),
      }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    return response.json() as Promise<unknown>;
  }

  /** Keep API and fixture operations scoped to the same operator. */
  private caller() {
    return { remote: this.remote, principal: 'isolated-operator' };
  }

  /** Inspect the real landing, prior evidence and the continuation outcome. */
  private async verify(execution: string) {
    const receipt = await this.requests.read(this.caller(), this.id);
    const outcome = receipt.outcome as { kind: string; commit: string };
    assert.equal(outcome.kind, 'merged', JSON.stringify(receipt.outcome));
    assert.equal(receipt.execution, execution);
    assert.equal(receipt.revision, this.git.prior);
    assert.equal(this.dispatches, 1);
    this.project.git('fetch', 'origin', 'staging');
    assert.equal(this.project.git('rev-parse', 'FETCH_HEAD'), outcome.commit);
    assert.equal(this.project.git('show', '-s', '--format=%P', outcome.commit), this.git.revision);
    assert.equal(this.project.git('show', outcome.commit + ':baseline'), 'retained contribution');
    const { rows } = await this.database.query<{ observation: Record<string, unknown> }>(
      'SELECT content::jsonb AS observation FROM arcnexus_coordination.events WHERE project=$1 ORDER BY id',
      [this.remote],
    );
    assert(rows.some(({ observation }) => observation.protectedStagingVerified));
    assert(rows.some(({ observation }) => observation.publicationHold));
    assert(rows.some(({ observation }) => observation.stagingRecovery));
  }
}
