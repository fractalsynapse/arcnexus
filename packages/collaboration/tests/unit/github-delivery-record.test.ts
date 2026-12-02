import assert from 'node:assert/strict';
import test from 'node:test';
import {
  documentVerifiedReview,
  hasVerifiedReviewComment,
  latestReviewClose,
  type ReviewClosureState,
} from '../../src/github-delivery-record.js';
import type { PublishedPull } from '../../src/index.js';

export const suite = { owner: 'collaboration', level: 'unit', tags: ['regression'] } as const;

const review = {
  url: 'https://github.com/example/record/pull/12',
  source: 'a'.repeat(40),
  target: 'staging',
  landing: 'b'.repeat(40),
};

/** Expose a forge review independently of the staging Git ref. */
class ReviewFixture {
  readonly comments: string[] = [];
  readonly stateChanges: string[] = [];
  readonly provider = {
    observe: async () => this.current,
    comment: async (body: string) => {
      this.comments.push(body);
    },
    commented: async (body: string) => this.comments.includes(body),
    changeState: async (state: 'open' | 'closed') => this.update(state),
    lastClose: async () => this.lastClose,
  };
  current: PublishedPull = {
    url: review.url,
    head: review.source,
    target: review.target,
    state: 'open',
    commit: null,
  };
  onClose?: () => void;
  onReopen?: () => void;
  private closure?: ReviewClosureState;
  lastClose?: { id: string; byApp: boolean };

  /** Document the same immutable commit on any number of retries. */
  complete() {
    return documentVerifiedReview('example/record', review, this.provider, {
      state: () => this.closure,
      record: (state) => {
        this.closure = state;
      },
    });
  }

  /** Apply the modeled close and any independent concurrent provider changes. */
  private update(state: 'open' | 'closed') {
    if (state === 'open') this.onReopen?.();
    this.current = { ...this.current, state };
    this.stateChanges.push(state);
    if (state === 'closed') {
      this.lastClose = { id: String(this.stateChanges.length), byApp: true };
      this.onClose?.();
    }
    return this.current;
  }
}

test('links the verified commit once and reports the actual closed PR state', async () => {
  const fixture = new ReviewFixture();
  assert.equal((await fixture.complete()).state, 'closed');
  assert.equal((await fixture.complete()).state, 'closed');
  assert.equal(fixture.comments.length, 1);
  assert.deepEqual(fixture.stateChanges, ['closed']);
  assert(fixture.comments[0]?.includes('/commit/' + review.landing));
});

test('keeps a newer or retargeted open PR and still reports the earlier delivered commit', async () => {
  const fixture = new ReviewFixture();
  fixture.current = { ...fixture.current, head: 'c'.repeat(40) };
  assert.equal((await fixture.complete()).state, 'open');
  assert.equal(fixture.comments.length, 1);
  assert.deepEqual(fixture.stateChanges, []);
});

test('reopens work that retargeted while the original review was being closed', async () => {
  const fixture = new ReviewFixture();
  fixture.onClose = () => {
    fixture.current = { ...fixture.current, target: 'different' };
  };
  assert.equal((await fixture.complete()).state, 'open');
  assert.deepEqual(fixture.stateChanges, ['closed', 'open']);
  assert.equal(fixture.current.target, 'different');
});

test('retries a failed reopening of newer work without repeating the verified comment or close', async () => {
  const fixture = new ReviewFixture();
  fixture.onClose = () => {
    fixture.current = { ...fixture.current, head: 'c'.repeat(40) };
  };
  fixture.onReopen = () => {
    throw new Error('provider unavailable');
  };
  await assert.rejects(fixture.complete(), /provider unavailable/);
  fixture.onReopen = undefined;
  assert.equal((await fixture.complete()).state, 'open');
  assert.equal(fixture.comments.length, 1);
  assert.deepEqual(fixture.stateChanges, ['closed', 'open']);
  assert.equal(fixture.current.head, 'c'.repeat(40));
});

test('keeps a newer review closed by another author and preserves its actual state', async () => {
  const fixture = new ReviewFixture();
  fixture.onClose = () => {
    fixture.current = { ...fixture.current, target: 'other' };
    fixture.lastClose = { id: '2', byApp: false };
  };
  assert.equal((await fixture.complete()).state, 'closed');
  assert.deepEqual(fixture.stateChanges, ['closed']);
});

test('requires the exact App comment and trusts the latest closure actor', () => {
  const body = 'verified delivery';
  const app = { id: 3, actor: 'scope[bot]' };
  const expected = { body, app: app.id, actor: app.actor };
  assert.equal(hasVerifiedReviewComment([{ ...expected, app: null }], body, app), false);
  assert.equal(hasVerifiedReviewComment([{ ...expected, actor: 'human' }], body, app), false);
  assert.equal(hasVerifiedReviewComment([{ ...expected, body: 'different' }], body, app), false);
  assert.equal(hasVerifiedReviewComment([expected], body, app), true);
  assert.deepEqual(
    latestReviewClose(
      [
        { id: '12', actor: { login: 'maintainer', type: 'User' } },
        { id: '11', actor: { login: 'scope[bot]', type: 'Bot' } },
      ],
      'scope[bot]',
    ),
    { id: '12', byApp: false },
  );
});
