import assert from 'node:assert/strict';
import test from 'node:test';
import type { CapacityHandoff, CapacityDecision } from '../../src/index.js';
import { boundary, CapacityFixture, identity } from '../fixtures/capacity-handoff.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

const focused = { ...identity, receipt: 'focused-F' };
const refine = {
  ...identity,
  receipt: 'refine-R',
  revision: 'b'.repeat(40),
  runtime: { image: 'sha256:' + 'c'.repeat(64), base: 'sha256:' + 'd'.repeat(64) },
};

function setup() {
  const fixture = new CapacityFixture();
  for (const target of [focused, refine]) {
    const configured = structuredClone(fixture.configured);
    configured.request = target.receipt;
    configured.revision = target.revision;
    configured.image.approvedImage = target.runtime.image;
    configured.image.base = target.runtime.base;
    fixture.receipts.set(target.receipt, { admitted: true, configured, compatible: true });
  }
  fixture.available = false;
  fixture.occupants = [{ id: 'worker-R', identity: structuredClone(refine) }];
  return fixture;
}

// Proposed optional third argument extends the canonical public decide call.
// Reflect permits compilation against the old signature; ignoring R reaches
// the intended occupied-state assertion rather than a missing-method error.
function decide(
  handoff: CapacityHandoff,
  consumer: (scope: CapacityDecision) => Promise<void>,
  yielding = refine,
): Promise<void> {
  return Reflect.apply(handoff.decide, handoff, [focused, consumer, yielding]);
}

function conjunction(scope: CapacityDecision) {
  assert.equal(scope.observation.state, 'occupied');
  assert.deepEqual(scope.observation.identity, focused);
  assert.deepEqual(scope.observation.occupants, [{ id: 'worker-R', identity: refine }]);
}

test('distinct F compatibility and exact R occupancy authorize a safe-boundary decision', async () => {
  const fixture = setup();
  const handoff = await fixture.open();
  await decide(handoff, async (scope) => {
    conjunction(scope);
    const acknowledgment = { receipt: refine.receipt, focused, boundary, evidence: ['yield-R'] };
    assert.deepEqual(await scope.commit(async () => acknowledgment), acknowledgment);
    await assert.rejects(scope.commit(async () => assert.fail('duplicate yield')));
  });
  assert.deepEqual(fixture.events, ['enter', 'leave']);
  handoff.close();
});

test('either incompatible pinned runtime or revoked admission refuses yield', async () => {
  for (const target of [focused, refine]) {
    for (const field of ['compatible', 'admitted'] as const) {
      const fixture = setup();
      fixture.receipts.get(target.receipt)![field] = false;
      const handoff = await fixture.open();
      await decide(handoff, async (scope) => {
        assert.equal(scope.observation.state, 'unavailable');
        await assert.rejects(scope.commit(async () => assert.fail('invalid yield')));
      });
      handoff.close();
    }
  }
});

test('both identities revalidate admission, assignment and runtime before authorization', async () => {
  for (const target of [focused, refine]) {
    for (const change of ['admission', 'assignment', 'runtime', 'compatibility'] as const) {
      const fixture = setup();
      const handoff = await fixture.open();
      await decide(handoff, async (scope) => {
        conjunction(scope);
        const record = fixture.receipts.get(target.receipt)!;
        if (change === 'admission') record.admitted = false;
        if (change === 'assignment') record.configured.revision = 'e'.repeat(40);
        if (change === 'runtime') record.configured.image.base = 'sha256:' + 'f'.repeat(64);
        if (change === 'compatibility') record.compatible = false;
        await assert.rejects(scope.commit(async () => assert.fail('stale conjunction')));
      });
      handoff.close();
    }
  }
});

test('substituted yielding identities cannot authorize F', async () => {
  for (const substitution of [
    { receipt: 'unrelated' },
    { provider: 'other-provider' },
    { project: 'other-project' },
    { revision: focused.revision },
    { runtime: focused.runtime },
  ]) {
    const handoff = await setup().open();
    await assert.rejects(
      decide(
        handoff,
        async (scope) => {
          await scope.commit(async () => assert.fail('substituted R committed'));
        },
        { ...refine, ...substitution },
      ),
    );
    handoff.close();
  }
});

test('unrelated occupancy cannot authorize yield', async () => {
  const fixture = setup();
  fixture.occupants[0]!.identity.receipt = 'unrelated';
  const handoff = await fixture.open();
  await decide(handoff, async (scope) => {
    assert.equal(scope.observation.state, 'unavailable');
    await assert.rejects(scope.commit(async () => assert.fail('unrelated occupancy')));
  });
  handoff.close();
});

test('connection and occupancy replacement invalidate the private conjunction baseline', async () => {
  for (const change of ['disconnect', 'occupancy'] as const) {
    const fixture = setup();
    const handoff = await fixture.open();
    await decide(handoff, async (scope) => {
      conjunction(scope);
      if (change === 'disconnect') fixture.connection.abort();
      else fixture.occupants[0]!.id = 'replacement-worker';
      scope.observation.occupants = structuredClone(fixture.occupants);
      await assert.rejects(scope.commit(async () => assert.fail('invalidated yield')));
    });
    handoff.close();
  }
});

test('expired conjunction refuses reuse and uncertain yield requires reconciliation', async () => {
  const fixture = setup();
  const handoff = await fixture.open();
  let retained!: CapacityDecision;
  await decide(handoff, async (scope) => {
    conjunction(scope);
    retained = scope;
  });
  await assert.rejects(retained.commit(async () => assert.fail('expired yield')));
  await assert.rejects(
    decide(handoff, async (scope) => {
      await scope.commit(async () => {
        throw new Error('uncertain durable yield');
      });
    }),
    /uncertain durable yield/,
  );
  await decide(handoff, async (scope) => {
    conjunction(scope);
    await scope.commit(async () => 'reconciled acknowledgment');
  });
  assert.deepEqual(fixture.occupants, [{ id: 'worker-R', identity: refine }]);
  fixture.occupants = [];
  fixture.available = true;
  await handoff.decide(focused, async (scope) => {
    assert.equal(scope.observation.state, 'available');
    assert.equal(await scope.commit(async () => 'claim-F'), 'claim-F');
  });
  handoff.close();
});
