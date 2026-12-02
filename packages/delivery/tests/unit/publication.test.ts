import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GitHubCheckFailure,
  type GitHubPullObservation,
  type PublishedPull,
} from '../../../collaboration/src/index.js';

import {
  accepted,
  fixture,
  url,
  prepareReview,
  type FixtureProvider,
} from '../fixtures/publication-calls.js';

export const suite = { owner: 'delivery', level: 'unit', tags: ['regression'] } as const;

test('DE-5: a missing push is attempted only after remote absence is observed', async () => {
  const actions = fixture();
  await prepareReview(accepted, actions);
  assert.deepEqual(actions.calls, [
    'observe PR',
    'observe staging',
    'observe 10-task',
    'validate',
    'push',
    'open',
    'verify',
  ]);
});

test('DE-5: reuse a push or an open PR after a lost provider response', async () => {
  const pushed = fixture(undefined, accepted.head);
  await prepareReview(accepted, pushed);
  assert.deepEqual(pushed.calls, [
    'observe PR',
    'observe staging',
    'observe 10-task',
    'open',
    'verify',
  ]);
  const opened = fixture(
    { url, head: accepted.head, target: accepted.target, state: 'open', commit: null },
    accepted.head,
  );
  await prepareReview(accepted, opened);
  assert.deepEqual(opened.calls, ['observe PR', 'observe 10-task', 'observe staging', 'verify']);
});

test('DE-5: a closed retained PR is rejected after observation without mutation', async () => {
  const actions = fixture({
    url,
    head: accepted.head,
    target: accepted.target,
    state: 'closed',
    commit: null,
  });
  await assert.rejects(prepareReview(accepted, actions), /retained review must still be open/);
  assert.deepEqual(actions.calls, ['observe PR']);
});

const repair = {
  ...accepted,
  correctionReview: url,
  correction: { failure: 'fault', landing: 'failed-landing', base: accepted.parent },
};
const repairedReview = 'https://github.com/example/target/pull/21';

test('DE-24: a closed review creates one corrective review tied to the original issue and landing', async () => {
  const actions = replacementReview();
  assert.equal(await prepareReview(repair, actions), repairedReview);
  assert.deepEqual(
    actions.events.find((event) => event.correctiveReviewOpened)?.correctiveReviewOpened,
    {
      failure: repair.correction.failure,
      url: repairedReview,
    },
  );
  assert.equal(
    await prepareReview(repair, {
      ...actions,
      correctiveReview: { opening: true, url: repairedReview },
    }),
    repairedReview,
  );
  assert.equal(actions.calls.filter((call) => call === 'open corrective review').length, 1);
});

test('DE-24: uncertain replacement and a closed contributor review cannot open another PR', async () => {
  const actions = replacementReview();
  await assert.rejects(
    prepareReview(repair, { ...actions, correctiveReview: { opening: true } }),
    /Reconcile the corrective review/,
  );
  await assert.rejects(
    prepareReview({ ...repair, contributor: { pr: url, issue: 'tracking issue' } }, actions),
    /does not match the retained candidate|retained review must still be open/,
  );
  assert(!actions.calls.includes('open corrective review'));
});

function replacementReview() {
  const actions = fixture(undefined, accepted.head);
  const events: Record<string, unknown>[] = [];
  const provider: FixtureProvider = {
    ...actions.provider,
    async boundPublication(uri) {
      return {
        url: uri,
        head: uri === url ? 'prior-head' : accepted.head,
        target: accepted.target,
        state: uri === url ? 'closed' : 'open',
        commit: null,
      };
    },
    async pull(_base, _head, _title, description) {
      assert(description.includes('#10') && description.includes(url));
      actions.calls.push('open corrective review');
      return repairedReview;
    },
  };
  return {
    ...actions,
    events,
    provider,
    record: (event: Record<string, unknown>) => events.push(event),
  };
}

test('successful verification retains earlier check attempts before making a review ready', async () => {
  const actions = fixture(undefined, accepted.head);
  const evidence: GitHubPullObservation = {
    repository: 'example/target',
    pr: url,
    head: accepted.head,
    observedChecks: [
      { runId: 41, conclusion: 'FAILURE' },
      { runId: 42, conclusion: 'SUCCESS' },
    ],
  };
  const verify = async (
    _pr: string,
    _head: string,
    _base: string,
    _state?: string,
    _branch?: string,
    observe?: (value: GitHubPullObservation, result: 'pending' | 'verified') => void,
  ) => observe?.(evidence, 'verified');
  const events: Record<string, unknown>[] = [];
  await prepareReview(accepted, {
    ...actions,
    provider: { ...actions.provider, verify },
    record: (event) => events.push(event),
  });
  const verified = events.findIndex((event) => event.publicationVerification);
  assert(verified >= 0);
  assert.deepEqual(events[verified]?.publicationVerification, evidence);
});

test('cancelling pending verification retains the evidence without recording acceptance', async () => {
  const actions = fixture(undefined, accepted.head);
  const evidence = { repository: 'example/target', pr: url, head: accepted.head };
  const verify = async (
    _pr: string,
    _head: string,
    _base: string,
    _state?: string,
    _branch?: string,
    observe?: (value: GitHubPullObservation, result: 'pending' | 'verified') => void,
  ) => {
    observe?.(evidence, 'pending');
    throw new DOMException('Held during polling', 'AbortError');
  };
  const events: Record<string, unknown>[] = [];
  await assert.rejects(
    prepareReview(accepted, {
      ...actions,
      provider: { ...actions.provider, verify },
      record: (event) => events.push(event),
    }),
    { name: 'AbortError' },
  );
  const pending = events.find((event) => event.publicationVerificationPending);
  assert.equal(pending?.publicationVerificationPending, evidence);
  assert(
    !events.some((event) => event.publicationVerification || event.publicationAction === 'merge'),
  );
});

test('a failed review check keeps its original failure when the PR comment is unavailable', async () => {
  const actions = fixture(undefined, accepted.head);
  const check = { name: 'repository-ci', conclusion: 'FAILURE' };
  const evidence = { repository: 'example/target', pr: url, head: accepted.head, checks: [check] };
  const failure = new GitHubCheckFailure(url, accepted.head, check, 'check log', evidence);
  const results: unknown[] = [];
  let flushes = 0;
  await assert.rejects(
    prepareReview(accepted, {
      ...actions,
      provider: {
        ...actions.provider,
        verify: async () => {
          throw failure;
        },
      },
      retainReviewChecks: (pr, value, result) => results.push({ pr, value, result }),
      flushReviewUpdates: async () => {
        flushes++;
        throw new Error('Comment access is unavailable');
      },
    }),
    (error) => error === failure,
  );
  assert.deepEqual(results, [{ pr: url, value: evidence, result: 'failed' }]);
  assert.equal(flushes, 1);
});

test('DE-5: conflicting publication identities and unavailable reads stop before mutation', async () => {
  const conflict = fixture(undefined, 'different-head');
  await assert.rejects(prepareReview(accepted, conflict), /branch changed/);
  assert.deepEqual(conflict.calls, ['observe PR', 'observe staging', 'observe 10-task']);
  const unavailable = fixture();
  unavailable.provider.publication = async () => {
    throw new Error('GitHub unavailable');
  };
  await assert.rejects(prepareReview(accepted, unavailable), /unavailable/);
  assert.deepEqual(unavailable.calls, []);
});

function expectedVerification(pr: string, merged = false) {
  return [pr, accepted.head, accepted.target, merged ? 'MERGED' : 'OPEN', accepted.branch];
}

/** Control staging observations and assert that provider gates receive retained identities. */
function scenario(pull?: PublishedPull, remote?: string, bases = [accepted.parent]) {
  const actions = fixture(pull, remote);
  const provider: FixtureProvider = {
    ...actions.provider,
    async remoteHead(branch) {
      const head = await actions.provider.remoteHead(branch);
      return branch === accepted.target ? (bases.length > 1 ? bases.shift() : bases[0]) : head;
    },
    async verify(...args) {
      assert.deepEqual(args.slice(0, 5), expectedVerification(url, pull?.state === 'merged'));
      assert.equal(typeof args[5], 'function');
      await actions.provider.verify();
    },
  };
  return { ...actions, provider };
}

const resumedPull: PublishedPull = {
  url,
  head: accepted.head,
  target: accepted.target,
  state: 'open',
  commit: null,
};

for (const remote of [undefined, accepted.head]) {
  test(`DE-BASE: moved staging prevents initial publication with remote ${remote}`, async () => {
    const actions = scenario(undefined, remote, ['moved-base']);
    await assert.rejects(prepareReview(accepted, actions), /reviewed staging base moved/);
    assert.deepEqual(actions.calls, ['observe PR', 'observe staging']);
  });
}

test('DE-BASE: moved staging prevents merge of a resumed PR', async () => {
  const actions = scenario(resumedPull, accepted.head, ['moved-base']);
  await assert.rejects(prepareReview(accepted, actions), /reviewed staging base moved/);
  assert.deepEqual(actions.calls, ['observe PR', 'observe 10-task', 'observe staging']);
});

for (const state of ['open', 'merged'] as const) {
  for (const field of ['head', 'target'] as const) {
    test(`DE-IDENTITY: conflicting ${state} PR ${field} prevents mutation`, async () => {
      const pull = { ...resumedPull, state, commit: 'observed-merge', [field]: 'conflict' };
      const actions = scenario(pull, accepted.head);
      await assert.rejects(
        prepareReview(accepted, actions),
        /does not match the retained candidate/,
      );
      assert.deepEqual(actions.calls, ['observe PR']);
    });
  }
}

for (const remote of [undefined, 'conflicting-head']) {
  test(`DE-IDENTITY: resumed PR refuses remote branch ${remote}`, async () => {
    const actions = scenario(resumedPull, remote);
    await assert.rejects(prepareReview(accepted, actions), /reviewed source branch changed/);
    assert.deepEqual(actions.calls, ['observe PR', 'observe 10-task']);
  });
}

test('DE-GATES: resumed publication uses the observed PR identity at every gate', async () => {
  const observedUrl = 'https://github.com/example/target/pull/37';
  const actions = fixture({ ...resumedPull, url: observedUrl }, accepted.head);
  const provider: FixtureProvider = {
    ...actions.provider,
    async verify(...args) {
      assert.deepEqual(args.slice(0, 5), expectedVerification(observedUrl));
      await actions.provider.verify();
    },
  };
  const result = await prepareReview(accepted, { ...actions, provider });
  assert.equal(result, observedUrl);
  assert.deepEqual(actions.calls, ['observe PR', 'observe 10-task', 'observe staging', 'verify']);
});

test('DE-GATES: rejected checks prevent a ready review', async () => {
  const actions = scenario(resumedPull, accepted.head);
  const failure = new Error('Required checks or review failed');
  actions.provider.verify = async () => {
    throw failure;
  };
  await assert.rejects(prepareReview(accepted, actions), (error) => error === failure);
});

test('DE-GATES: pending verification withholds the review until the gate resolves', async () => {
  const actions = scenario(resumedPull, accepted.head);
  let resolve!: () => void;
  const promise = new Promise<void>((resume) => {
    resolve = resume;
  });
  let signalStarted!: () => void;
  const started = new Promise<void>((resume) => {
    signalStarted = resume;
  });
  const verify = actions.provider.verify;
  actions.provider.verify = async (...args) => {
    await verify(...args);
    signalStarted();
    await promise;
  };
  const publication = prepareReview(accepted, actions);
  await started;
  try {
    assert.deepEqual(actions.calls, ['observe PR', 'observe 10-task', 'observe staging', 'verify']);
  } finally {
    resolve();
    await publication;
  }
  assert.equal(await publication, url);
});
