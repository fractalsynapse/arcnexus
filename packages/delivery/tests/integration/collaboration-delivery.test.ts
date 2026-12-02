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

test(
  'a resumed delivery publishes templated records alongside real checked and staging commits',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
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

function assertRecordPresentation(proof: ReturnType<typeof publishedRecords>) {
  assert.match(proof.issue!, /## Scope and ownership/);
  assert.match(proof.issue!, /Keep the original requirement/);
  assert.match(proof.issue!, /Retain the original issue and acceptance/);
  assert.match(proof.issue!, /work.*implementation/i);
  assert.match(proof.issue!, /Preserve checked bytes and exact answers/);
  assert.match(proof.issue!, /ArcNexus run #\d+ · recovery-report\.md/);
  assert.match(proof.checkpoint, /checked\.txt/);
  assert(proof.progress.every((text) => !/^#+ /m.test(text)));
  assert.match(proof.review!, /^Part of #7\n/);
  assert.match(proof.review!, /Retain checked\.txt so Retry can continue/);
  assert.match(proof.review!, /## Verification/);
  const [narrative, verification] = proof.review!.split('## Verification', 2);
  assert.doesNotMatch(narrative!, /tests passed|1045 passes|checks remain delivery gates/i);
  assert.match(verification!, /Passed · fixture-check/);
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
