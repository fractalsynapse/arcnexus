import assert from 'node:assert/strict';
import { Context } from 'cordis';
import type { TestContext } from 'node:test';
import {
  gitRepositoryPlugin,
  type GitPublication,
  type PublishedPull,
} from '../../../collaboration/src/index.js';
import { gitDeliveryPlugin, type HostedGitDelivery } from '../../src/index.js';
import { PreparedRecoveryFixture, withIntegrationLease } from './prepared-publication.js';

/** Model durable upstream effects independently of reopened local task sessions. */
export class PublicationProvider {
  readonly calls: string[] = [];
  pull?: PublishedPull;
  head?: string;
  opened = 0;
  reviewBody?: string;
  deliveredBody?: string;
  merged = 0;
  lose?: 'push' | 'open' | 'merge';
  unavailable = false;
  branchUnavailable = false;
  readonly deletedBranches: string[] = [];
  moveDuringVerify = false;
  onVerify?: () => void;

  /** Bind only external operations while real task services retain their own records. */
  constructor(
    private readonly fixture: PreparedRecoveryFixture,
    private readonly t: TestContext,
  ) {
    this.observe();
    this.effects();
    this.documents();
    withIntegrationLease(fixture);
    fixture.hostedPublication = this.bind();
  }

  /** Select the independently replaceable Git effect while preserving the protected journal. */
  enableExactMerge() {
    this.canPublish = true;
  }

  canPublish = true;
  private landingUnavailable = false;

  /** Mount the real deterministic preparation and supply an isolated local staging ref. */
  private async bind(): Promise<HostedGitDelivery> {
    const transport = new Context();
    const remote = this.fixture.git('config', '--local', '--get', 'remote.origin.url');
    await transport.use(
      gitRepositoryPlugin({
        remote,
        kind: 'push',
        directBranches: true,
        staging: 'staging',
        protectedBranch: 'main',
      }),
    );
    const repository = transport.gitRepository;
    const context = new Context();
    context.provide('gitRepository', {
      prepare: repository.prepare.bind(repository),
      publish: repository.publish.bind(repository),
      remoteHead: async (_root, branch) => this.observeBranch(branch),
      observesLanding: async (_root, publication) => this.confirmsLanding(publication),
    });
    await context.use(gitDeliveryPlugin);
    return {
      git: context.gitDelivery,
      dispatch: async ({ publication, review }) => {
        assert('landing' in publication);
        return this.land(publication, review);
      },
    };
  }

  /** Observe task-branch deletion as an external effect, keeping the provider harness small. */
  private observeDeletion() {
    this.t.mock.method(this.fixture.provider, 'deleteBranch', async (branch: string) => {
      this.calls.push('delete ' + branch);
      this.deletedBranches.push(branch);
      this.head = undefined;
    });
  }

  /** Observe complete upstream identities before any missing effect can be retried. */
  private observe() {
    const mock = this.t.mock;
    mock.method(this.fixture.provider, 'publication', async (branch: string) => {
      this.calls.push('observe PR ' + branch);
      if (this.unavailable)
        throw Object.assign(new Error('Credential unavailable: restore provider access'), {
          stdout: 'Complete provider observation stdout\n  retained detail\n',
          stderr: 'Complete provider observation stderr\n  restore credentials\n',
        });
      return this.pull && { ...this.pull };
    });
    mock.method(this.fixture.provider, 'remoteHead', async (branch: string) =>
      this.observeBranch(branch),
    );
    this.observeDeletion();
    mock.method(this.fixture.provider, 'verify', async (url: string, head: string) => {
      this.calls.push('verify ' + head);
      assert.equal(url, this.pull?.url);
      assert.equal(head, this.pull?.head);
      this.onVerify?.();
      if (this.moveDuringVerify) this.fixture.advance('later.txt', 'later staging work\n');
    });
    mock.getter(this.fixture.provider, 'stagingChecks', () => ({
      policy: async () => [{ kind: 'status', context: 'fixture' }] as never,
      verify: async () => {},
    }));
    mock.method(this.fixture.provider, 'retainRevision', async () => {});
  }

  /** Prove exact landed identity in the fixture staging ref independently of PR state. */
  private confirmsLanding({ landing, tree, expectedTarget }: GitPublication) {
    this.calls.push('confirm ' + landing);
    if (this.landingUnavailable) {
      this.landingUnavailable = false;
      return false;
    }
    return (
      this.fixture.git('merge-base', landing, 'staging') === landing &&
      this.fixture.git('rev-parse', landing + '^{tree}') === tree &&
      this.fixture.git('rev-parse', landing + '^') === expectedTarget
    );
  }

  /** Preserve an unavailable branch lookup as distinct from a successful PR observation. */
  private observeBranch(branch: string) {
    this.calls.push('observe branch ' + branch);
    if (this.branchUnavailable && branch === '7-task')
      throw Object.assign(new Error('Issue-branch facts unavailable: restore branch access'), {
        stdout: 'Complete provider observation stdout\n  retained detail\n',
        stderr: 'Complete provider observation stderr\n  restore credentials\n',
      });
    return branch === 'staging' ? this.fixture.git('rev-parse', 'staging') : this.head;
  }

  /** Apply each effect before optionally losing its acknowledgment. */
  private effects() {
    const mock = this.t.mock;
    mock.method(
      this.fixture.provider,
      'push',
      async (_root: string, branch: string, head: string) => {
        this.calls.push('push ' + head);
        assert.equal(branch, '7-task');
        this.head = head;
        if (this.pull?.state === 'open') this.pull = { ...this.pull, head };
        this.fixture.checkpoints.push(head);
        this.lost('push');
      },
    );
  }

  /** Capture the text at the same isolated boundary used by GitHub. */
  private documents() {
    const mock = this.t.mock;
    mock.method(
      this.fixture.provider,
      'documentPublication',
      async (input: Parameters<PreparedRecoveryFixture['provider']['documentPublication']>[0]) => {
        this.deliveredBody = input.record?.text;
        return this.pull!;
      },
    );
    mock.method(
      this.fixture.provider,
      'pull',
      async (target: string, branch: string, _title: string, body: string) => {
        this.reviewBody = body;
        this.calls.push('open ' + branch);
        assert.equal(this.pull, undefined, 'A second PR would abandon retained publication');
        this.opened++;
        this.pull = {
          url: 'https://github.com/example/round-consumption/pull/17',
          target,
          head: this.head!,
          state: 'open',
          commit: null,
        };
        this.lost('open');
        return this.pull.url;
      },
    );
  }

  /** Land the exact prepared commit using the retained staging parent as the Git lease. */
  private land(publication: GitPublication, review?: string) {
    const { landing, reviewedSource, expectedTarget, target } = publication;
    const observed = this.fixture.git('rev-parse', 'staging');
    if (!this.canPublish) return { kind: 'refused' as const, reason: 'No guarded Git transport' };
    if (observed !== expectedTarget) return { kind: 'stale' as const, branch: target, observed };
    this.calls.push('merge ' + reviewedSource);
    assert.equal(review, this.pull?.url);
    assert.equal(reviewedSource, this.head);
    this.fixture.git('update-ref', 'refs/heads/staging', landing, expectedTarget);
    this.fixture.git('reset', '--hard', landing);
    this.merged++;
    this.pull = { ...this.pull!, state: 'merged', head: reviewedSource, commit: landing };
    if (this.lose === 'merge') this.landingUnavailable = true;
    this.lost('merge');
    return { kind: 'published' as const, commit: landing };
  }

  /** Retain the completed upstream operation while reporting a lost transport response once. */
  private lost(effect: 'push' | 'open' | 'merge') {
    if (this.lose !== effect) return;
    this.lose = undefined;
    throw new Error('Lost ' + effect + ' acknowledgment after upstream effect');
  }
}

import { HostTask } from '../../../execution/src/index.js';
export function beforeCouncil(t: TestContext, provider: PublicationProvider, offset: number) {
  const note = HostTask.prototype.note;
  let decisions = 0;
  t.mock.method(
    HostTask.prototype,
    'note',
    function (this: HostTask, ...args: Parameters<typeof note>) {
      if ('councilDecision' in args[0]) {
        assert(
          provider.calls.slice(offset).every((call) => call.startsWith('observe ')),
          JSON.stringify(provider.calls.slice(offset)),
        );
        decisions++;
      }
      return note.apply(this, args);
    },
  );
  return () => assert.equal(decisions, 1);
}
