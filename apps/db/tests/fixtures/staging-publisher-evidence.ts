import {
  isNativeGitHubMerge,
  mergeIntentEvent,
  type GitStagingDispatch,
  type RepositoryMergeDispatch,
} from '../../../../packages/collaboration/src/index.js';
import type { Client } from 'pg';
import {
  retainedGitMergeObservation,
  retainGitMergeAcknowledgment,
  type Journal,
} from '../../../../packages/coordination/src/index.js';
import assert from 'node:assert/strict';

/** Reuse the same observation shapes the Delivery fence emits. */
export function recordPublication(journal: Journal, input: RepositoryMergeDispatch) {
  journal.record({
    publication: {
      ...publication(),
      verification: verificationIdentity(publication()),
    },
  });
  journal.record(mergeIntentEvent(input.publication));
}

export function recordNativeVerdict(
  journal: Journal,
  input: ReturnType<typeof publication>,
  acceptance?: string,
) {
  journal.record({
    candidate: { digest: input.candidate },
    verdict: {
      candidate: input.candidate,
      kind: 'accepted',
      verification: verificationIdentity(input, acceptance),
    },
  });
}

export function recordExternalReview(
  journal: Journal,
  input: ReturnType<typeof publication>,
  reviewDecision: 'APPROVED' | 'REVIEW_REQUIRED' | 'CHANGES_REQUESTED' | null,
) {
  journal.record({
    publicationVerification: { pr: input.pr, head: input.head, reviewDecision },
  });
}

function verificationIdentity(input: ReturnType<typeof publication>, acceptance = 'criteria') {
  return {
    tree: input.candidate,
    base: input.parent,
    capture: 'model',
    acceptance,
    inputs: 'checks',
  };
}

export function publication() {
  return {
    branch: '9-task',
    pr: 'https://github.com/example/project/pull/9',
    target: 'staging',
    head: 'a'.repeat(40),
    parent: 'b'.repeat(40),
    candidate: 'c'.repeat(40),
  };
}

export function gitDispatch(
  remote: string,
  receipt: string,
  worker: string,
  run: number,
): GitStagingDispatch {
  const { head, parent, candidate, pr, target } = publication();
  return {
    receipt,
    worker,
    run,
    review: pr,
    publication: {
      remote,
      target,
      expectedTarget: parent,
      reviewedSource: head,
      tree: candidate,
      landing: 'd'.repeat(40),
    },
  };
}

export async function verifyObservationScope(database: Client, input: RepositoryMergeDispatch) {
  const { publication, worker, receipt } = input;
  if (!isNativeGitHubMerge(publication)) return;
  const observation = { publication, worker, receipt };
  assert.deepEqual(await retainedGitMergeObservation(database, observation), {
    acknowledgment: undefined,
  });
  assert.equal(
    await retainedGitMergeObservation(database, { ...observation, worker: 'peer' }),
    undefined,
  );
  const altered = { ...observation, publication: { ...publication, target: 'main' } };
  assert.equal(await retainedGitMergeObservation(database, altered), undefined);
}

/** Preserve a known gateway ID across acknowledgment loss without overwriting the first. */
export async function verifyGatewayAcknowledgment(
  database: Client,
  { publication, worker, receipt }: RepositoryMergeDispatch,
) {
  if (!isNativeGitHubMerge(publication)) return;
  const refused = {
    kind: 'refused' as const,
    providerRequest: 'github-request',
    reason: 'Review gate',
  };
  await retainGitMergeAcknowledgment(database, { receipt, publication }, refused);
  await retainGitMergeAcknowledgment(
    database,
    { receipt, publication },
    { ...refused, providerRequest: 'different-request' },
  );
  assert.deepEqual(await retainedGitMergeObservation(database, { receipt, worker, publication }), {
    acknowledgment: refused,
  });
}
