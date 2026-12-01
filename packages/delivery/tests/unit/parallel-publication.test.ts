import assert from 'node:assert/strict';
import test from 'node:test';
import type { PublishedPull } from '../../../collaboration/src/index.js';
import { publish, StagingBaseMoved, type Publication } from '../../src/index.js';
import { accepted, fixture, url } from '../fixtures/publication-calls.js';

export const suite = { owner: 'delivery', level: 'unit', tags: ['regression'] } as const;

const open = {
  url,
  head: accepted.head,
  target: accepted.target,
  state: 'open',
  commit: null,
} as const;
type IntegrationAction = NonNullable<Parameters<typeof publish>[1]['withLease']>;

/** Track the durable merge marker across releases and reopened holders. */
function integrationFixture(calls: string[]) {
  let pending = false;
  const withLease: IntegrationAction = async (run) => {
    calls.push('acquire staging integration');
    return run({
      pending,
      async begin() {
        assert(!pending);
        pending = true;
        calls.push('begin exact merge');
      },
      async resolved() {
        assert(pending);
        pending = false;
        calls.push('resolve exact merge');
      },
    });
  };
  return { withLease, isPending: () => pending };
}

test('DE-18: parallel publication holds when the provider cannot condition on the reviewed base', async () => {
  const actions = fixture(open, accepted.head);
  await assert.rejects(
    publish(accepted, { ...actions, withLease: integrationFixture(actions.calls).withLease }),
    /exact reviewed staging base/,
  );
  assert.deepEqual(actions.calls, [
    'observe PR',
    'observe 10-task',
    'observe staging',
    'verify',
    'acquire staging integration',
    'observe PR',
    'observe staging',
  ]);
});

test('DE-19: a known contributor PR cannot fall back to opening another PR', async () => {
  const actions = fixture(undefined, accepted.head);
  const contributor = { pr: url, issue: 'https://github.com/example/target/issues/10' };
  await assert.rejects(
    publish(
      { ...accepted, contributor },
      {
        ...actions,
        ...integrationFixture(actions.calls),
        protectedMerge: async () => {
          throw new Error('Unexpected merge');
        },
      },
    ),
    /exact contributor pull request/i,
  );
  assert(!actions.calls.includes('open'));
  assert(!actions.calls.includes('push'));
});

/** Isolate the modeled upstream and prove the guard supplies both accepted identities. */
class ExactProvider {
  readonly actions = fixture(open, accepted.head);
  readonly integration = integrationFixture(this.actions.calls);
  readonly verified: string[] = [];
  expected = accepted;
  pull: PublishedPull = open;
  staging = accepted.parent;
  lose = false;
  atomicStale?: string;

  /** Attempt publication using only the injected provider and the same integration lease. */
  run(publication = this.expected) {
    return publish(publication, { ...this.actions, provider: this.provider, ...this.integration });
  }

  /** Replace the exact accepted identity while retaining the same PR. */
  observe(publication: Publication, pullURL = this.pull.url) {
    this.pull = { ...open, url: pullURL, head: publication.head };
    this.expected = publication;
  }

  private readonly provider = {
    ...this.actions.provider,
    publication: async (branch: string) => {
      assert.equal(branch, this.expected.branch);
      return this.pull;
    },
    remoteHead: async (branch: string) =>
      branch === accepted.target ? this.staging : this.pull.head,
    verify: async (_pr: string, head: string) => {
      this.verified.push(head);
      assert.equal(head, this.expected.head);
    },
    mergeExact: async (pr: string, head: string, issue: string, parent: string) => {
      assert.deepEqual(
        [pr, head, issue, parent],
        [this.pull.url, this.expected.head, this.expected.issue, this.staging],
      );
      if (this.lose) throw new Error('Connection lost after sending the merge');
      if (this.atomicStale) {
        this.staging = this.atomicStale;
        return { kind: 'stale' as const, observedBase: this.staging };
      }
      this.staging = 'integration-' + head;
      this.pull = { ...this.pull, state: 'merged', commit: this.staging };
      return { kind: 'merged' as const, commit: this.staging };
    },
    confirm: async (commit: string, tree: string, target: string, parent?: string) => {
      assert.deepEqual(
        [commit, tree, target, parent],
        [this.pull.commit, this.expected.candidate, accepted.target, this.expected.parent],
      );
    },
  };
}

/** Require exactly one guarded merge operation and no legacy provider effect. */
function assertSingleExactEffect(provider: ExactProvider) {
  assert.deepEqual(
    provider.actions.calls.filter((call) => call.includes('exact merge')),
    ['begin exact merge', 'resolve exact merge'],
  );
  assert(!provider.actions.calls.includes('merge'));
}

async function assertStale(provider: ExactProvider, observed: string) {
  await assert.rejects(
    provider.run(),
    (error: unknown) =>
      error instanceof StagingBaseMoved &&
      error.expected === accepted.parent &&
      error.observed === observed,
  );
  assertSingleExactEffect(provider);
}

test('DE-18: a stale sibling keeps its PR and needs fresh acceptance before requesting merge', async () => {
  const provider = new ExactProvider();
  const first = await provider.run();
  assert(!provider.integration.isPending());

  const stale = {
    ...accepted,
    branch: '11-task',
    issue: '11',
    head: 'second-head',
    candidate: 'second-tree',
  };
  const siblingPR = 'https://github.com/example/target/pull/21';
  provider.observe(stale, siblingPR);
  await assertStale(provider, first.commit);
  assert(!provider.verified.includes(stale.head));

  provider.observe({
    ...stale,
    head: 'rereviewed-head',
    candidate: 'rereviewed-tree',
    parent: first.commit,
  });
  assert.equal((await provider.run()).pr, siblingPR);
  assert(!provider.actions.calls.includes('open'));
  assert(!provider.integration.isPending());
});

test('DE-18: lost exact merge response never authorizes another attempt before reconciliation', async () => {
  const provider = new ExactProvider();
  provider.lose = true;
  await assert.rejects(provider.run(), /unresolved staging merge/);
  assert(provider.integration.isPending());
  await assert.rejects(provider.run(), /provider has not confirmed the merge/);
  assert(provider.integration.isPending());
  provider.pull = { ...open, state: 'merged', commit: 'integrated' };
  assert.deepEqual(await provider.run(), { pr: url, commit: 'integrated' });
  assert(!provider.integration.isPending());
  assertSingleExactEffect(provider);
});

test('DE-18: a definite atomic base refusal returns stale evidence and clears the marker', async () => {
  const provider = new ExactProvider();
  provider.atomicStale = 'staging-advanced-during-send';
  await assertStale(provider, provider.atomicStale);
  assert(!provider.integration.isPending());
  assert.equal(provider.pull.state, 'open');
});
