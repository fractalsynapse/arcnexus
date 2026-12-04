import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boundary,
  CapacityFixture,
  completion,
  identity,
  type Decision,
} from '../fixtures/capacity-handoff.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

// These are controlled protocol regressions, not native Docker or PostgreSQL proof.
test('installed public handoff preserves exact admission and runtime identity', async () => {
  const fixture = new CapacityFixture();
  const handoff = await fixture.open();
  await handoff.decide(identity, async (scope) => {
    assert.deepEqual(scope.observation, { identity, state: 'available', occupants: [] });
    assert.equal(scope.signal.aborted, false);
    assert.equal(await scope.commit(async () => 'claim-a'), 'claim-a');
  });
  assert.deepEqual(fixture.events, ['enter', 'leave']);
  handoff.close();
});

test('configuration admission alone cannot establish compatible runtime', async () => {
  const fixture = new CapacityFixture();
  fixture.compatible = false;
  const handoff = await fixture.open();
  await handoff.decide(identity, async (scope) => {
    assert.equal(scope.observation.state, 'unavailable');
    assert.ok(scope.observation.reason);
    await assert.rejects(scope.commit(async () => assert.fail('incompatible allocation')));
  });
  handoff.close();
});

test('substituted admission identities never reach a durable consumer', async () => {
  const fixture = new CapacityFixture();
  const handoff = await fixture.open();
  const substitutions = [
    { operator: 'operator-b' },
    { provider: 'provider-b' },
    { project: 'project-b' },
    { remote: 'https://github.com/example/other.git' },
    { receipt: 'receipt-b' },
    { revision: 'd'.repeat(40) },
    { runtime: { ...identity.runtime, image: 'sha256:' + 'e'.repeat(64) } },
    { runtime: { ...identity.runtime, base: 'sha256:' + 'f'.repeat(64) } },
  ];
  for (const substitution of substitutions) {
    await assert.rejects(
      handoff.decide({ ...identity, ...substitution }, async () => {
        assert.fail('substituted identity reached consumer');
      }),
    );
  }
  handoff.close();
});

test('occupied capacity attributes the exact yielding receipt instead of a provider count', async () => {
  const fixture = new CapacityFixture();
  fixture.available = false;
  fixture.occupants = [{ id: 'refine-container', identity: structuredClone(identity) }];
  const handoff = await fixture.open();
  await handoff.decide(identity, async (scope) => {
    assert.equal(scope.observation.state, 'occupied');
    assert.deepEqual(scope.observation.occupants, fixture.occupants);
    const acknowledgment = await scope.commit(async () => ({
      receipt: identity.receipt,
      boundary,
      evidence: ['durable-yield-a'],
    }));
    assert.deepEqual(acknowledgment, {
      receipt: identity.receipt,
      boundary,
      evidence: ['durable-yield-a'],
    });
  });
  fixture.occupants[0]!.identity.receipt = 'sibling-receipt';
  await handoff.decide(identity, async (scope) => {
    assert.equal(scope.observation.state, 'unavailable');
    await assert.rejects(scope.commit(async () => assert.fail('sibling authorized yield')));
  });
  handoff.close();
});

test('competing claims re-observe occupancy under the same provider serialization', async () => {
  const fixture = new CapacityFixture();
  const handoff = await fixture.open();
  const entered = completion();
  const proceed = completion();
  const first = handoff.decide(identity, async (scope) => {
    entered.resolve();
    await proceed.promise;
    await scope.commit(async () => {
      fixture.available = false;
    });
  });
  await entered.promise;
  const second = handoff.decide(identity, async (scope) => {
    assert.equal(scope.observation.state, 'unavailable');
    await assert.rejects(scope.commit(async () => assert.fail('slot spent twice')));
  });
  assert.deepEqual(fixture.events, ['enter']);
  proceed.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(fixture.events, ['enter', 'leave', 'enter', 'leave']);
  handoff.close();
});

test('pending decisions revalidate disconnect, revocation, assignment and runtime replacement', async () => {
  for (const invalidate of invalidations) {
    const fixture = new CapacityFixture();
    const handoff = await fixture.open();
    await handoff.decide(identity, async (scope) => {
      assert.equal(scope.observation.state, 'available');
      invalidate(fixture);
      await assert.rejects(scope.commit(async () => assert.fail('stale decision committed')));
    });
    handoff.close();
  }
});

const invalidations = [
  (fixture: CapacityFixture) => fixture.connection.abort(),
  (fixture: CapacityFixture) => {
    fixture.admitted = false;
  },
  (fixture: CapacityFixture) => {
    fixture.configured.revision = 'b'.repeat(40);
  },
  (fixture: CapacityFixture) => {
    fixture.configured.image.approvedImage = 'sha256:' + 'd'.repeat(64);
  },
  (fixture: CapacityFixture) => {
    fixture.compatible = false;
  },
];

test('expired decision capabilities and copied observations cannot authorize replay', async () => {
  const handoff = await new CapacityFixture().open();
  let retained!: Decision;
  await handoff.decide(identity, async (scope) => {
    retained = scope;
  });
  await assert.rejects(retained.commit(async () => assert.fail('expired capability committed')));
  handoff.close();
  await assert.rejects(handoff.decide(identity, async () => assert.fail('closed handoff reused')));
});

test('failed launch or uncertain commit requires reconciliation before another allocation', async () => {
  const fixture = new CapacityFixture();
  const handoff = await fixture.open();
  await assert.rejects(
    handoff.decide(identity, async (scope) =>
      scope.commit(async () => {
        fixture.available = false;
        fixture.compatible = false;
        throw new Error('launch outcome uncertain');
      }),
    ),
    /launch outcome uncertain/,
  );
  await handoff.decide(identity, async (scope) => {
    assert.equal(scope.observation.state, 'unavailable');
    await assert.rejects(scope.commit(async () => assert.fail('uncertain slot reused')));
  });
  fixture.compatible = true;
  fixture.available = true;
  await handoff.decide(identity, async (scope) => {
    assert.equal(await scope.commit(async () => 'reconciled-claim'), 'reconciled-claim');
  });
  handoff.close();
});

test('public snapshots cannot hide changed occupancy or replay a consumed capability', async () => {
  const fixture = new CapacityFixture();
  const handoff = await fixture.open();
  await handoff.decide(identity, async (scope) => {
    fixture.occupants = [{ id: 'new-worker', identity }];
    scope.observation.occupants = structuredClone(fixture.occupants);
    await assert.rejects(scope.commit(async () => assert.fail('mutated snapshot authorized')));
  });
  await handoff.decide(identity, async (scope) => {
    await scope.commit(async () => 'committed');
    await assert.rejects(scope.commit(async () => assert.fail('decision replayed')));
  });
  handoff.close();
});

test('signal-aware durable consumer rolls back on disconnect before authorization', async () => {
  const fixture = new CapacityFixture();
  const handoff = await fixture.open();
  let committed = false;
  await assert.rejects(
    handoff.decide(identity, async (scope) =>
      scope.commit(async () => {
        await Promise.resolve();
        fixture.connection.abort();
        scope.signal.throwIfAborted();
        committed = true;
      }),
    ),
  );
  assert.equal(committed, false);
  handoff.close();
});
