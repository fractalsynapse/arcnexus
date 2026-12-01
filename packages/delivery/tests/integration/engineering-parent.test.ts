import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { RecoveredAssessment } from '../../../verification/tests/fixtures/recovered-assessment.js';
import { integrate } from '../../src/index.js';
import type { Publication } from '../../src/publication.js';

export const suite = { owner: 'delivery', level: 'integration', tags: ['regression'] } as const;

/** Keep active architecture on a distinct ref and identify the actual assessment checkout. */
function recovered(fixture: RecoveredAssessment) {
  const authority = fixture.advance('capture');
  fixture.git(fixture.root, 'branch', 'approved-architecture', authority.source.revision);
  fixture.git(fixture.root, 'reset', '--hard', fixture.original.source.revision);
  fixture.resume(fixture.original, authority);
  fixture.git(fixture.root, 'worktree', 'remove', join(fixture.directory, 'initial-checkpoint'));
  fixture.git(fixture.task.worktree!, 'checkout', '7-task');
  const checkout = fixture.git(fixture.task.worktree!, 'rev-parse', 'HEAD');
  assert.notEqual(checkout, fixture.original.source.revision);
  assert.notEqual(checkout, authority.source.revision);
  assert.notEqual(authority.source.revision, fixture.original.source.revision);
  return { authority: authority.source.revision, checkout };
}

test('accepted production assembly retains its engineering parent after authority adoption', async (t) => {
  const fixture = new RecoveredAssessment(t);
  const { authority, checkout } = recovered(fixture);
  const candidate = await fixture.assemble();
  const verdict = await fixture.run(candidate);
  assert(verdict.kind === 'accepted' && verdict.verification);
  assert.equal(verdict.verification.base, fixture.original.source.revision);
  assert.equal(verdict.verification.capture, authority);
  fixture.task.record({ candidate, verdict });
  const result = await integrate(fixture.task, candidate, verdict, new AbortController().signal);
  assert(result.kind === 'blocked', JSON.stringify(result));
  assert.match(result.reason, /authoritative fenced Git publisher/);
  const publication = fixture.task
    .observations<{ publication?: Publication }>()
    .findLast((event) => event.publication)?.publication;
  assert.equal(publication?.parent, fixture.original.source.revision);
  assert.notEqual(publication?.parent, authority);
  assert.notEqual(publication?.parent, checkout);
  assert.equal(publication?.candidate, candidate.digest);
  assert.deepEqual(publication?.verification, verdict.verification);
});
