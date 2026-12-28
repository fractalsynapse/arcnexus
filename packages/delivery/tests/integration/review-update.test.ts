import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import nativeTest from 'node:test';
import { HostTask } from '../../../execution/src/index.js';
import { PreparedRecoveryFixture, prepared } from '../fixtures/prepared-publication.js';
import { PublicationProvider } from '../fixtures/publication-provider.js';
export const suite = {
  owner: 'delivery',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const test = process.env.ARCNEXUS_NATIVE_TESTS === '1' ? nativeTest : nativeTest.skip;

for (const change of ['target', 'staging', 'interrupt'] as const)
  test('replacement review preserves observed PR across ' + change, async (t) => {
    const fixture = new PreparedRecoveryFixture(t);
    const provider = new PublicationProvider(fixture, t);
    await prepared(fixture);
    provider.lose = 'open';
    assert.equal((await fixture.run()).kind, 'failed');
    const { url, head } = provider.pull!;
    fixture.advance();
    const hook = changeDuringReview(t, provider, fixture, change);
    const offset = provider.calls.length;
    const result = await fixture.run();
    assert.notEqual(result.kind, 'merged');
    if (change === 'target') assert.match(providerDiagnostic(result), /another/);
    assert.equal(provider.head, head);
    assert(
      provider.calls.slice(offset).every((call) => call.startsWith('observe ')),
      JSON.stringify(provider.calls.slice(offset)),
    );
    if (change === 'interrupt') {
      hook.mock.restore();
      fixture.advance('later.txt', 'subsequent staging work\n');
      const retried = await fixture.run();
      assert.equal(retried.kind, 'merged', JSON.stringify(retried));
      assert.equal(provider.pull?.url, url);
    }
  });

function changeDuringReview(
  t: nativeTest.TestContext,
  provider: PublicationProvider,
  fixture: PreparedRecoveryFixture,
  change: string,
) {
  const note = HostTask.prototype.note;
  return t.mock.method(
    HostTask.prototype,
    'note',
    function (this: HostTask, ...args: Parameters<typeof note>) {
      if ('councilDecision' in args[0]) {
        if (change === 'interrupt') throw Error('Interrupted before decision');
        if (change === 'target') provider.pull = { ...provider.pull!, target: 'another' };
        else fixture.advance('later.txt', 'subsequent staging work\n');
      }
      return note.apply(this, args);
    },
  );
}

test('replacement review recovers a lost push followed by an interrupted replacement without moving the observed PR', async (t) => {
  const fixture = new PreparedRecoveryFixture(t);
  const provider = new PublicationProvider(fixture, t);
  await prepared(fixture);
  provider.lose = 'open';
  assert.equal((await fixture.run()).kind, 'failed');
  const original = provider.head;
  fixture.advanceImplementation();
  provider.lose = 'push';
  const lost = await fixture.run();
  assert.equal(lost.kind, 'blocked', JSON.stringify(lost));
  assert.match(providerDiagnostic(lost), /Lost push acknowledgment[\s\S]*PublicationProvider/);
  const observed = provider.head;
  assert.notEqual(observed, original);
  fixture.advanceImplementation('staging.txt', 'changed staging\n');
  const hook = changeDuringReview(t, provider, fixture, 'staging');
  const moved = await fixture.run();
  hook.mock.restore();
  assert.equal(moved.kind, 'blocked', JSON.stringify(moved));
  assert.equal(provider.head, observed);
  const result = await fixture.run();
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  assert.equal(provider.opened, 1);
  assert.equal(provider.calls.filter((c) => c === 'push ' + observed).length, 1);
});

function providerDiagnostic(result: Awaited<ReturnType<PreparedRecoveryFixture['run']>>) {
  assert(result.kind === 'blocked');
  const path = result.evidence.findLast((file) =>
    file.endsWith('publication-provider-failure.log'),
  );
  assert(path);
  return readFileSync(path, 'utf8');
}
