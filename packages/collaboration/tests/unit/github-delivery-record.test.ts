import assert from 'node:assert/strict';
import test from 'node:test';
import { documentVerifiedReview } from '../../src/github-delivery-record.js';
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
    commented: async (marker: string) => this.comments.some((body) => body.endsWith(marker)),
    changeState: async (state: 'open' | 'closed') => this.update(state),
  };
  current: PublishedPull = {
    url: review.url,
    head: review.source,
    target: review.target,
    state: 'open',
    commit: null,
  };
  onClose?: () => void;

  /** Document the same immutable commit on any number of retries. */
  complete() {
    return documentVerifiedReview('example/record', review, this.provider);
  }

  /** Apply the modeled close and any independent concurrent provider changes. */
  private update(state: 'open' | 'closed') {
    this.current = { ...this.current, state };
    this.stateChanges.push(state);
    if (state === 'closed') this.onClose?.();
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
