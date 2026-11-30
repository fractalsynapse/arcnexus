import assert from 'node:assert/strict';
import nativeTest from 'node:test';
import {
  PreparedRecoveryFixture,
  prepared,
  withIntegrationLease,
} from '../fixtures/prepared-publication.js';
import { PublicationProvider } from '../fixtures/publication-provider.js';

export const suite = {
  owner: 'delivery',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

const test = process.env.ARCNEXUS_NATIVE_TESTS === '1' ? nativeTest : nativeTest.skip;
const file = 'baseline';

for (const overlapsPeer of [false, true]) {
  test(`DE-18: checked conflict repair preserves independent incoming hunks (overlap: ${overlapsPeer})`, async (t) => {
    const fixture = new PreparedRecoveryFixture(t, true);
    const provider = new PublicationProvider(fixture, t);
    provider.enableExactMerge();
    const lease = withIntegrationLease(fixture);
    await introduceOverlappingChanges(fixture, provider, overlapsPeer);
    const result = await fixture.run();
    assert.equal(provider.opened, 1);
    assert.equal(fixture.issues, 1);
    if (overlapsPeer) {
      assert(
        result.kind === 'blocked' && /incoming staging changes/.test(result.reason),
        JSON.stringify(result),
      );
      assert.deepEqual(lease(), { begun: 0, pending: false });
      assert.equal(
        fixture.git('show', 'staging:' + file),
        siblingHunks('incoming', 'incoming').trimEnd(),
      );
    } else {
      assert(result.kind === 'merged', JSON.stringify(result));
      assert.equal(
        fixture.git('show', result.commit + ':' + file),
        siblingHunks('combined', 'incoming').trimEnd(),
      );
      assert.deepEqual(lease(), { begun: 1, pending: false });
    }
  });
}

/** Change one region in both executions and a separate region only on staging. */
async function introduceOverlappingChanges(
  fixture: PreparedRecoveryFixture,
  provider: PublicationProvider,
  overlapsPeer: boolean,
) {
  fixture.advanceImplementation(file, siblingHunks('base', 'base'));
  fixture.stagingInitialEdit = (task) =>
    fixture.repairCheckedFile(task, siblingHunks('candidate', 'base'), file);
  await prepared(fixture);
  fixture.stagingSteward = (task) =>
    fixture.repairCheckedFile(
      task,
      siblingHunks('combined', overlapsPeer ? 'candidate' : 'base'),
      file,
    );
  let staging: string | undefined;
  provider.onVerify = () => {
    staging ??= fixture.advanceImplementation(file, siblingHunks('incoming', 'incoming'));
  };
}

function siblingHunks(mode: string, peer: string) {
  return `mode=${mode}\nalpha\nbravo\ncharlie\ndelta\necho\nfoxtrot\ngolf\npeer=${peer}\n`;
}
