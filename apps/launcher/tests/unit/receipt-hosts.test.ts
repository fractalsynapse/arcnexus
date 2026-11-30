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
    available: async () => ({ credentials: capture.credentials, running: [], existing: undefined }),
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
    offer: () => hosts.offer(capture, target, [assignment.credentials]),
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
