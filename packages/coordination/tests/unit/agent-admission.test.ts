import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import { catalogPlugin } from '../../../catalog/src/index.js';
import { isolatedPostgresPlugin, isolatedPostgresUrl } from '../../../database/src/index.js';
import * as coordination from '../../src/index.js';
import { RequiredCheckFixture } from '../fixtures/required-check.js';

export const suite = {
  owner: 'coordination',
  level: 'unit',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

function latch() {
  let signal!: () => void;
  const promise = new Promise<void>((resolve) => {
    signal = resolve;
  });
  return { signal, promise };
}

async function setup(t: TestContext) {
  const scope = new Context();
  await scope.use(isolatedPostgresPlugin(t));
  const store = scope.isolatedPostgres;
  const remote = 'https://github.com/example/' + randomUUID() + '.git';
  const fixture = new RequiredCheckFixture(store.url, remote);
  store.beforeDrop(() => fixture.close());
  await fixture.open();
  const { owner, claimed, journal } = await fixture.admit('Observe real overlapping turns');
  await scope.use(catalogPlugin(fixture.database, async () => ({ revision: 'a'.repeat(40) })));
  const operator = fixture.caller.principal;
  const { id } = await scope.catalog.add(operator, { remote });
  const bind = async (worker = owner.worker) => {
    const context = new Context();
    await context.use(
      coordination.agentAdmissionPlugin({ ...owner, worker, connectionString: store.url }),
    );
    return context.agentAdmission;
  };
  return {
    bind,
    owner,
    fixture,
    claimed,
    journal,
    cancel: () => fixture.requests.cancel(fixture.caller, owner.request),
    limit: (value: number) => scope.catalog.agentConcurrency(operator, id, value),
  };
}

function hold(admission: Context['agentAdmission'], signal: AbortSignal) {
  const entered = latch(),
    release = latch(),
    waiting = latch();
  const result = admission.run(
    signal,
    async () => {
      entered.signal();
      await release.promise;
    },
    waiting.signal,
  );
  const joined = Promise.race([entered.promise, result]);
  return {
    joined,
    waiting: Promise.race([waiting.promise, result]),
    finish: async () => {
      release.signal();
      await result;
    },
    result,
  };
}

const native = { skip: !isolatedPostgresUrl };
test(
  'project admission grows while queued and shrinks without cancelling live turns',
  native,
  async (t) => {
    const { bind, limit } = await setup(t);
    const admission = await bind();
    const first = hold(admission, t.signal);
    await first.joined;
    const rest = [hold(admission, t.signal), hold(admission, t.signal), hold(admission, t.signal)];
    await Promise.all(rest.map((turn) => turn.waiting));
    await limit(4);
    await Promise.all(rest.map((turn) => turn.joined));
    await limit(1);
    const last = hold(admission, t.signal);
    await last.waiting;
    let active = false;
    void last.joined.then(() => {
      active = true;
    });
    await Promise.all(rest.map((turn) => turn.finish()));
    assert(!active);
    await first.finish();
    await last.joined;
    await last.finish();
  },
);

test(
  'stale worker, failed activation and cancellation preserve the other turn',
  native,
  async (t) => {
    const { bind } = await setup(t);
    const stale = await bind(randomUUID());
    await assert.rejects(
      stale.run(t.signal, async () => assert.fail('stale writer ran')),
      /claim/,
    );
    const valid = await bind();
    await assert.rejects(
      valid.run(t.signal, async () => {
        throw Error('broken provider');
      }),
      /broken provider/,
    );
    const first = hold(valid, t.signal);
    await first.joined;
    const abort = new AbortController();
    const second = hold(valid, abort.signal);
    await second.waiting;
    const refused = assert.rejects(second.joined, /abort/i);
    abort.abort();
    await refused;
    await first.finish();
    assert.equal(await valid.run(t.signal, async () => 42), 42);
  },
);

test(
  'receipt cancellation rejects a queued turn before the occupied slot opens',
  native,
  async (t) => {
    const { bind, cancel } = await setup(t);
    const admission = await bind();
    const first = hold(admission, t.signal);
    await first.joined;
    try {
      const second = hold(admission, t.signal);
      await second.waiting;
      const rejected = assert.rejects(second.joined, /claim/);
      await cancel();
      await rejected;
    } finally {
      await first.finish();
    }
  },
);

test(
  'the original submission clock survives releasing and reclaiming an unfinished receipt',
  native,
  async (t) => {
    const { fixture, owner, claimed, journal } = await setup(t);
    journal.close();
    assert.ok(Number.isSafeInteger(claimed.submittedAt));
    assert(await fixture.requests.recover(owner, (worker) => worker === owner.worker));
    const next = await fixture.requests.claim({
      ...owner,
      revision: claimed.revision,
      worker: randomUUID(),
    });
    assert.equal(next?.id, owner.request);
    assert.equal(next.submittedAt, claimed.submittedAt);
  },
);

test(
  'an open dispatch subscription observes project increases and decreases',
  native,
  async (t) => {
    const { bind, limit } = await setup(t);
    const current = await bind();
    const updates = current.limits!(t.signal)[Symbol.asyncIterator]();
    try {
      assert.equal((await updates.next()).value, 1);
      await limit(4);
      assert.equal((await updates.next()).value, 4);
      await limit(1);
      assert.equal((await updates.next()).value, 1);
    } finally {
      await updates.return?.();
    }
  },
);

test(
  'a clean hosted receipt can retrieve its previous accepted graph without sibling effects',
  native,
  async (t) => {
    const { journal, fixture, owner } = await setup(t);
    const task = journal.taskID;
    const goal = journal.goal;
    const accepted = {
      graph: { identity: randomUUID() },
      plan: { focus: 'Retain the assigned behavior' },
    };
    journal.record(accepted);
    journal.record({ checkpoint: 'must-never-cross' });
    const outcome = { kind: 'failed', reason: 'Interrupted', evidence: [] };
    journal.finish(outcome);
    await fixture.requests.settle(owner, owner.request, outcome);
    journal.close();
    const next = await fixture.admit(goal);
    assert.notEqual(next.owner.request, owner.request);
    assert.deepEqual(next.journal.events(), []);
    assert.deepEqual(next.journal.priorGraph(), {
      task,
      receipt: owner.request,
      records: [accepted],
    });
  },
);

test('a matching hosted objective cannot import another operator’s strategy', native, async (t) => {
  const { journal, fixture, owner } = await setup(t);
  const goal = journal.goal;
  journal.record({ graph: { identity: randomUUID() }, plan: { focus: 'Private criteria' } });
  const outcome = { kind: 'failed', reason: 'Interrupted', evidence: [] };
  journal.finish(outcome);
  await fixture.requests.settle(owner, owner.request, outcome);
  journal.close();
  fixture.caller.principal = randomUUID();
  const next = await fixture.admit(goal);
  assert.equal(next.journal.priorGraph(), undefined);
});
