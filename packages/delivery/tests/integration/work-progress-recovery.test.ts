import assert from 'node:assert/strict';
import nativeTest, { type TestContext } from 'node:test';
import type { RenderedRecord } from '../../../collaboration/src/index.js';
import type { Feedback } from '../../../direction/src/index.js';
import { PreparedRecoveryFixture, prepared } from '../fixtures/prepared-publication.js';
import { PublicationProvider } from '../fixtures/publication-provider.js';

export const suite = {
  owner: 'delivery',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const test = process.env.ARCNEXUS_NATIVE_TESTS === '1' ? nativeTest : nativeTest.skip;
const handoff: Feedback = {
  kind: 'escalation',
  requester: 'work',
  reason: 'Clarify handoff',
  question: 'Confirm the operating note.',
  evidence: [],
};

test('a failed final issue comment is retried after verified staging without another Git write', async (t) => {
  const fixture = new PreparedRecoveryFixture(t);
  const provider = new PublicationProvider(fixture, t);
  await prepared(fixture);
  provider.onVerify = () => fixture.tasks.at(-1)!.record({ feedback: handoff });
  const reconnect = unavailableIssueComments(t, fixture);
  const pending = await fixture.run();
  assert(pending.kind === 'blocked' && pending.resume === 'staging', JSON.stringify(pending));
  assert.match(pending.reason, /Staging is verified/);
  assert.equal(provider.merged, 1);
  reconnect();
  const recovered = await fixture.run();
  assert(recovered.kind === 'merged', JSON.stringify(recovered));
  assert.equal(recovered.commit, provider.pull?.commit);
  assert.equal(provider.merged, 1);
  assert.equal(provider.opened, 1);
  assert.equal(
    fixture.progressComments.filter(({ text }) => text.includes('Confirm the operating note'))
      .length,
    1,
  );
});

function unavailableIssueComments(t: TestContext, fixture: PreparedRecoveryFixture) {
  let unavailable = true;
  t.mock.method(fixture.provider, 'workComment', async (url: string, record: RenderedRecord) => {
    if (url === '7' && unavailable) throw new Error('Issue comments unavailable');
    if (url === '7') fixture.progressComments.push(record);
  });
  return () => {
    unavailable = false;
  };
}
