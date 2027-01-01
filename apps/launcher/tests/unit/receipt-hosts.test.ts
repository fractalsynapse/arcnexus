import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { hostAssignmentSchema } from '../../src/index.js';
import { ReceiptHosts } from '../../src/receipt-hosts.js';
import { assignment } from '../fixtures/host-assignment.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

const receipt = '891c6289-dbe8-4b85-87c0-0193fa2dc0d1';

test('a queued answer restarts its exact Host after the previous command exits', async (t) => {
  const fixture = lifecycle(t, true);
  await fixture.offer();
  assert.equal(fixture.launched.length, 1);
  fixture.depart(true);
  await fixture.restarted;
  assert.deepEqual(fixture.launched, [receipt, receipt]);
});

test('an unexpected Host exit recovers the same receipt without another gateway notice', async (t) => {
  const fixture = lifecycle(t, false);
  await fixture.offer();
  fixture.depart(false);
  await fixture.restarted;
  assert.deepEqual(fixture.launched, [receipt, receipt]);
});

function lifecycle(t: TestContext, alreadyRunning: boolean) {
  const capture = hostAssignmentSchema.parse(assignment);
  const launched: unknown[] = [];
  const exit = completion<boolean>();
  const restarted = completion<void>();
  const hosts = new ReceiptHosts({
    occupied: async () => [],
    available: async () => ({ available: true, existing: undefined }),
    start: async (input) => {
      launched.push(hostAssignmentSchema.parse(input).request);
      if (launched.length === 1) return { id: 'first', name: 'fixture', alreadyRunning };
      restarted.resolve();
      return { id: 'next', name: 'fixture', alreadyRunning: false };
    },
    wait: (id, signal) => (id === 'first' ? exit.promise : untilClosed(signal)),
  });
  t.after(() => hosts.close());
  const target = {
    id: receipt,
    state: 'queued',
    project: capture.project,
    revision: capture.revision,
  } as const;
  return {
    offer: () => hosts.offer(capture, target),
    launched,
    depart: exit.resolve,
    restarted: restarted.promise,
  };
}

function completion<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

function untilClosed(signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted) resolve(true);
    else signal.addEventListener('abort', () => resolve(true), { once: true });
  });
}

function yieldFixture(t: TestContext) {
  const capture = hostAssignmentSchema.parse(assignment);
  let occupied: Array<{ id: string; name: string; running: boolean }> = [];
  const yields: unknown[][] = [];
  const hosts = new ReceiptHosts(
    {
      occupied: async () => occupied,
      available: async () => ({ available: true, existing: undefined }),
      start: async (input) => {
        const target = hostAssignmentSchema.parse(input);
        occupied = [{ id: target.request, name: 'fixture', running: true }];
        return { id: target.request, name: 'fixture', alreadyRunning: false };
      },
      wait: () => new Promise<boolean>(() => undefined),
      requestYield: (...args) => yields.push(args),
    },
    () => 1,
  );
  t.after(() => hosts.close());
  return { capture, hosts, yields };
}

function queuedReceipt(
  capture: ReturnType<typeof hostAssignmentSchema.parse>,
  id: string,
  extra: Record<string, unknown>,
) {
  return {
    id,
    state: 'queued' as const,
    project: capture.project,
    revision: capture.revision,
    ...extra,
  };
}

test('focused queued work asks a running background Refine to yield at its boundary', async (t) => {
  const { capture, hosts, yields } = yieldFixture(t);
  const background = '891c6289-dbe8-4b85-87c0-0193fa2dc0d2';
  const focused = '891c6289-dbe8-4b85-87c0-0193fa2dc0d3';
  await hosts.offer(
    capture,
    queuedReceipt(capture, background, { priority: 'background', yieldable: true, ordinal: '1' }),
  );
  await hosts.offer(
    capture,
    queuedReceipt(capture, focused, { priority: 'focused', ordinal: '2' }),
  );
  assert.equal(yields.length, 1);
  assert.equal((yields[0]?.[1] as { id: string }).id, background);
  assert.equal((yields[0]?.[2] as { id: string }).id, focused);
});

function livePool(t: TestContext) {
  const capture = hostAssignmentSchema.parse(assignment);
  let limit = 1;
  const launched: string[] = [];
  const hosts = new ReceiptHosts(
    {
      occupied: async () => launched.map((id) => ({ id, name: 'fixture', running: true })),
      available: async () => ({ available: true, existing: undefined }),
      start: async () => {
        const id = 'host-' + (launched.length + 1);
        launched.push(id);
        return { id, name: 'fixture', alreadyRunning: false };
      },
      wait: (id, signal) =>
        id === 'host-1'
          ? new Promise<boolean>((resolve) =>
              signal.addEventListener('abort', () => resolve(true), { once: true }),
            )
          : Promise.resolve(false),
    },
    () => limit,
  );
  t.after(() => hosts.close());
  const target = (id: string) =>
    ({ id, state: 'queued', project: capture.project, revision: capture.revision }) as const;
  return { capture, hosts, launched, target, setLimit: (next: number) => (limit = next) };
}

test('runtime project concurrency reconfigures the pooled scheduler without restart', async (t) => {
  const pool = livePool(t);
  const first = pool.target('11111111-1111-4111-8111-111111111111');
  const second = pool.target('22222222-2222-4222-8222-222222222222');
  await pool.hosts.offer(pool.capture, first);
  await pool.hosts.offer(pool.capture, second);
  assert.deepEqual(pool.launched, ['host-1']);
  pool.setLimit(4);
  await pool.hosts.offer(pool.capture, second);
  assert.deepEqual(pool.launched, ['host-1', 'host-2']);
});
