import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import type { GitPublication, GitPublicationDraft } from '../../../collaboration/src/index.js';
import { gitDeliveryPlugin, type GitPublicationJournal } from '../../src/index.js';
import { accepted } from '../fixtures/publication-calls.js';

export const suite = { owner: 'delivery', level: 'unit', tags: ['regression'] } as const;

type IntegrationAction = GitPublicationJournal['withStagingIntegration'];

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
  readonly integration = integrationFixture([]);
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
    );
  }
}
