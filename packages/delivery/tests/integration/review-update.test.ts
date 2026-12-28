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
