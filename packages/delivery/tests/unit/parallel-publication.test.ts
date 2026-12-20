import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import {
  NativeGitHubMerge,
  type GitPublication,
  type GitPublicationDraft,
  type GitPublicationResult,
} from '../../../collaboration/src/index.js';
import { gitDeliveryPlugin, gitDeliveryWithMerge } from '../../src/index.js';
import { accepted } from '../fixtures/publication-calls.js';
import { fixtureStagingLease } from '../fixtures/staging-lease.js';

export const suite = { owner: 'delivery', level: 'unit', tags: ['regression'] } as const;

test('DE-22: reconcile the retained Git landing after a lost response without another dispatch', async () => {
  const fixture = await GitDeliveryFixture.create();
  await assert.rejects(fixture.land(), /exact Git landing/);
  assert(fixture.integration.isPending());
  await assert.rejects(fixture.land(), /exact Git landing/);
  assert.equal(fixture.dispatched, 1);
  fixture.visible = true;
  fixture.canPrepare = false;
  const resumed = await fixture.land();
  assert.equal(resumed, 'retained-landing');
  assert.equal(await fixture.land(), resumed);
  assert.equal(fixture.dispatched, 1);
  assert.deepEqual(fixture.events.slice(1), [{ gitLandingConfirmed: resumed }]);
  fixture.visible = false;
  await assert.rejects(fixture.land(), /exact Git landing/);
  assert.equal(fixture.dispatched, 1);
  assert(!fixture.integration.isPending());
});

/** Keep one modeled journal across Delivery calls without mounting any forge service. */
class GitDeliveryFixture {
  readonly events: unknown[] = [];
  readonly integration = fixtureStagingLease();
  readonly context = new Context();
  dispatched = 0;
  visible = false;
  canPrepare = true;

  private readonly intent: GitPublicationDraft = {
    remote: 'https://example.invalid/repo.git',
    target: accepted.target,
    expectedTarget: accepted.parent,
    reviewedSource: accepted.head,
    tree: accepted.candidate,
  };

  /** Mount the Delivery plugin with an independently supplied Git service. */
  static async create() {
    const fixture = new GitDeliveryFixture();
    fixture.context.provide('gitRepository', {
      prepare: async () => {
        if (!fixture.canPrepare) throw new Error('The pre-restart workspace is unavailable');
        return 'retained-landing';
      },
      observesLanding: async () => fixture.visible,
      remoteHead: async () => accepted.parent,
      publish: async (_worktree: string, publication: GitPublication) => {
        assert.deepEqual(publication, { ...fixture.intent, landing: 'retained-landing' });
        assert(fixture.integration.isPending());
        assert.deepEqual(fixture.events, [{ gitPublication: publication }]);
        fixture.dispatched++;
        throw new Error('The Git response was lost');
      },
    });
    await fixture.context.use(gitDeliveryPlugin);
    return fixture;
  }

  /** Use the same journal boundary as Delivery with a newly supplied request signal. */
  land() {
    return this.context.gitDelivery.land(
      {
        withStagingIntegration: this.integration.withLease,
        record: (observation) => this.events.push(observation),
        events: () => this.events,
        retained: undefined,
      },
      '/fixture',
      this.intent,
      new AbortController().signal,
      { issue: '17', policy: 'required', review: 'review:17' },
    );
  }
}

test('DE-22: preserve the native merge intent and provider attribution across restart', async () => {
  const fixture = new NativeMergeFixture();
  await fixture.mount();
  await assert.rejects(fixture.land(), /exact Git landing/);
  assert(fixture.integration.isPending());
  assert.equal(fixture.dispatches, 1);
  assert.deepEqual(fixture.events.slice(0, 2), [
    { gitMergeIntent: fixture.intent },
    { gitMergeRequest: { intent: fixture.intent, identity: 'provider-request' } },
  ]);

  fixture.visible = true;
  await fixture.mount();
  assert.equal(await fixture.land(), fixture.commit);
  assert.deepEqual(fixture.events.at(-1), {
    gitMergeLanded: { intent: fixture.intent, commit: fixture.commit },
    gitLandingConfirmed: fixture.commit,
  });
  assert.equal(fixture.dispatches, 1);
  assert(!fixture.integration.isPending());
});

test('DE-5: recover a definitive native refusal without replaying the claimed request', async () => {
  const fixture = new NativeMergeFixture();
  await fixture.mount();
  await assert.rejects(fixture.land(), /exact Git landing/);
  assert(fixture.integration.isPending());
  fixture.observed = { kind: 'refused', reason: 'The required review was refused' };
  await fixture.mount();
  await assert.rejects(fixture.land(), /required review was refused/);
  assert(!fixture.integration.isPending());
  assert.equal(fixture.dispatches, 1);
});

/** Restart the actual merge plugin while retaining the publication fence and journal. */
class NativeMergeFixture {
  readonly events: unknown[] = [];
  readonly integration = fixtureStagingLease();
  readonly commit = 'provider-produced-landing';
  readonly intent = {
    adapter: 'github-pr' as const,
    policy: 'repository-policy',
    remote: 'https://github.com/example/fixture.git',
    target: accepted.target,
    expectedTarget: accepted.parent,
    reviewedSource: accepted.head,
    tree: accepted.candidate,
    sourceBranch: '17-task',
    review: 'https://github.com/example/fixture/pull/17',
    message: 'A verified native landing',
  };
  private context!: Context;
  observed?: GitPublicationResult;
  visible = false;
  dispatches = 0;

  /** Bind the native adapter without giving the Git object service any write authority. */
  async mount() {
    const context = new Context();
    context.provide('gitRepository', {
      prepare: async () => assert.fail('Native prepare must not invent a landing object'),
      publish: async () => assert.fail('Native dispatch must not use guarded Git writes'),
      observesLanding: async (_root, publication) => publication.landing === this.commit,
      remoteHead: async () => accepted.parent,
    });
    const { adapter, policy } = this.intent;
    await context.use(
      gitDeliveryWithMerge(
        (git) =>
          new NativeGitHubMerge(
            git,
            { adapter, policy },
            async () =>
              this.observed ??
              (this.visible
                ? { kind: 'published', commit: this.commit }
                : { kind: 'uncertain', reason: 'The provider result is unavailable' }),
          ),
      ),
    );
    this.context = context;
  }

  /** Pass the exact retained intent through the fenced publishing entry. */
  land() {
    const { remote, target, expectedTarget, reviewedSource, tree, message, review, sourceBranch } =
      this.intent;
    return this.context.gitDelivery.land(
      {
        withStagingIntegration: this.integration.withLease,
        record: (observation) => this.events.push(observation),
        events: () => this.events,
        retained: undefined,
      },
      '/fixture',
      { remote, target, expectedTarget, reviewedSource, tree, message },
      new AbortController().signal,
      { issue: '17', policy: 'required', review, sourceBranch },
      async (publication) => {
        assert.deepEqual(publication, this.intent);
        assert(this.integration.isPending());
        this.dispatches++;
        return {
          kind: 'uncertain',
          reason: 'Acknowledgment lost',
          providerRequest: 'provider-request',
        };
      },
    );
  }
}
