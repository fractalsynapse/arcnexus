import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PreparedRecoveryFixture, prepared } from '../fixtures/prepared-publication.js';
import { PublicationProvider } from '../fixtures/publication-provider.js';

export const suite = {
  owner: 'delivery',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };

test(
  'a resumed delivery publishes templated records alongside real checked and staging commits',
  native,
  async (t) => {
    const fixture = new PreparedRecoveryFixture(t);
    const provider = new PublicationProvider(fixture, t);
    const original = await prepared(fixture);
    const result = await fixture.run();
    assert(result.kind === 'merged', JSON.stringify(result));
    assert(fixture.tasks.every((task) => task.taskID === original.task));
    assert.equal(fixture.issues, 1);
    assert.equal(provider.opened, 1);
    const proof = publishedRecords(fixture, provider, original.checkpoint, result.commit);
    assertRecordPresentation(proof);
    assert(proof.progress.some((text) => text.includes(original.checkpoint)));
    assert.equal(
      new Set(fixture.progressComments.map(({ key }) => key)).size,
      proof.progress.length,
    );
    assert(proof.verification!.includes(result.commit));
    assert.match(proof.resume, /collaboration:[\s\S]*Preserve checked bytes and exact answers/);
    assert(proof.resume.includes('checkpoint: ' + original.checkpoint));
    t.diagnostic(JSON.stringify({ collaborationProof: proof }));
  },
);

function acceptedAssignment(proof: ReturnType<typeof publishedRecords>) {
  assert.match(proof.issue!, /## Scope and ownership/);
  assert.match(proof.issue!, /Scope is pending Direction/);
  const accepted = proof.progress.filter((text) => text.includes('Assignment accepted.'));
  assert.equal(accepted.length, 1, JSON.stringify(proof.progress));
  const update = accepted[0]!;
  assert.match(update, /Keep the original requirement/);
  assert.match(update, /Retain the original issue and acceptance/);
  assert.match(update, /work.*implementation/i);
  assert.match(update, /Preserve checked bytes and exact answers/);
  assert.match(update, /ArcNexus run #\d+ · recovery-report\.md/);
}

function assertRecordPresentation(proof: ReturnType<typeof publishedRecords>) {
  acceptedAssignment(proof);
  assert.match(proof.checkpoint, /checked\.txt/);
  assert(proof.progress.every((text) => !/^#+ /m.test(text)));
  assert.match(proof.review!, /^Part of #7\n/);
  assert.match(proof.review!, /Retain checked\.txt so Retry can continue/);
  assert.match(proof.review!, /## Verification/);
  const [narrative, verification] = proof.review!.split('## Verification', 2);
  assert.doesNotMatch(narrative!, /tests passed|1045 passes|checks remain delivery gates/i);
  assert.match(verification!, /Passed · node recovery-check.mjs original/);
  assert.match(proof.review!, /Independent review accepted/);
  assert.match(proof.review!, /checked\.txt/);
  assert.match(proof.review!, /ArcNexus run #\d+ · recovery-report\.md/);
  assert.match(proof.review!, /Compare the reviewed changes/);
  assert.match(proof.review!, /^Staging verification is pending\.$/m);
  assert.doesNotMatch(proof.review!, /Applicable provider and staging checks are pending/);
  assert.doesNotMatch(proof.issue! + proof.review!, /\[private path\]|\/tmp\//);
  assert.match(proof.stagingCommit, /^fix\(work\): Preserve checked work across Retry \(#7\)/);
  assert.match(proof.stagingCommit, /Changes[\s\S]*checked\.txt/);
  assert.match(proof.verification!, /^Verified on staging/);
  assert.doesNotMatch(proof.verification!, /^#+ /m);
}

function publishedRecords(
  fixture: PreparedRecoveryFixture,
  provider: PublicationProvider,
  original: string,
  landed: string,
) {
  const request = fixture.tasks
    .at(-1)!
    .evidence.findLast((path) => path.endsWith('native-request.json'));
  assert(request);
  return {
    issue: fixture.issueBody,
    progress: fixture.progressComments.map(({ text }) => text),
    checkpoint: fixture.git('show', '-s', '--format=%B', original),
    review: provider.reviewBody,
    stagingCommit: fixture.git('show', '-s', '--format=%B', landed),
    verification: provider.deliveredBody,
    resume: (JSON.parse(readFileSync(request, 'utf8')) as { input: string }).input,
  };
}

test(
  'successful auto-merge retires the task branch and records closure checkpoint and metrics',
  native,
  async (t) => {
    const fixture = new PreparedRecoveryFixture(t);
    const provider = new PublicationProvider(fixture, t);
    await prepared(fixture);
    const result = await fixture.run();
    assert(result.kind === 'merged', JSON.stringify(result));
    assert.deepEqual(provider.deletedBranches, ['7-task']);
    const events = (fixture.observed.at(-1) ?? []) as Array<{
      taskBranchDeleted?: { branch?: string };
      closure?: { checkpoint?: string; metrics?: unknown };
    }>;
    assert.equal(
      events.findLast((event) => event.taskBranchDeleted)?.taskBranchDeleted?.branch,
      '7-task',
    );
    const closure = events.findLast((event) => event.closure)?.closure;
    assert.equal(closure?.checkpoint, result.commit);
    assert.equal('metrics' in (closure ?? {}), true);
    const retried = await fixture.run();
    assert(retried.kind === 'merged', JSON.stringify(retried));
    assert.deepEqual(provider.deletedBranches, ['7-task']);
  },
);

test(
  'a guarded merge failure preserves the candidate and task branch without deleting it',
  native,
  async (t) => {
    const fixture = new PreparedRecoveryFixture(t);
    const provider = new PublicationProvider(fixture, t);
    await prepared(fixture);
    provider.moveDuringVerify = true;
    const result = await fixture.run();
    assert.equal(result.kind, 'blocked', JSON.stringify(result));
    assert.equal(provider.merged, 0);
    assert.deepEqual(provider.deletedBranches, []);
    assert(provider.head);
  },
);

test(
  'provider check transitions refresh one review with idempotent templated facts',
  native,
  async (t) => {
    const fixture = new PreparedRecoveryFixture(t);
    const provider = new PublicationProvider(fixture, t);
    await prepared(fixture);
    const reviews: { url: string; text: string }[] = [];
    t.mock.method(
      fixture.provider,
      'workComment',
      async (url: string, { text }: { text: string }) => {
        if (url.includes('/pull/')) reviews.push({ url, text });
      },
    );
    t.mock.method(fixture.provider, 'verify', checkTransitions);
    const outcome = await fixture.run();
    assert(outcome.kind === 'merged', JSON.stringify(outcome));
    assert.equal(provider.opened, 1);
    assert.deepEqual(
      reviews.map(({ url }) => url),
      [provider.pull?.url, provider.pull?.url],
    );
    assert.match(reviews[0]!.text, /Pending · repository-ci/);
    assert.match(reviews[1]!.text, /Passed · repository-ci/);
    assert.doesNotMatch(reviews[1]!.text, /pending/i);
  },
);

/** Observe the same pending check twice before its verified replacement. */
async function checkTransitions(
  ...[pr, head, , , , observe, beforeWait]: Parameters<
    PreparedRecoveryFixture['provider']['verify']
  >
) {
  const identity = { pr, head, repository: 'example/round-consumption' };
  const pending = { ...identity, checks: [{ name: 'repository-ci', status: 'IN_PROGRESS' }] };
  for (const observation of [pending, pending]) {
    observe?.(observation, 'pending');
    await beforeWait?.();
  }
  observe?.(
    {
      ...identity,
      confirmedChecks: [{ name: 'repository-ci', status: 'COMPLETED', conclusion: 'SUCCESS' }],
    },
    'verified',
  );
}
