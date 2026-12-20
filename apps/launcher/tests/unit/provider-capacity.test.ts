import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { hostAssignmentSchema } from '../../src/index.js';
import { providerHasSlot, ReceiptHosts, type ReceiptRuntime } from '../../src/receipt-hosts.js';
import { hostConcurrency } from '../../src/settings.js';
import { assignment } from '../fixtures/host-assignment.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

test('the provider worker count is a configurable positive integer', () => {
  assert.equal(hostConcurrency(), 3);
  assert.equal(hostConcurrency('2'), 2);
  for (const invalid of ['0', '-1', '1.5', '']) assert.throws(() => hostConcurrency(invalid));
});

test('worker capacity reuses a slot only for the receipt that owns it', () => {
  const worker = { id: 'existing-host', running: true };
  assert.equal(providerHasSlot([worker], { available: false }, 3), false);
  assert.equal(providerHasSlot([worker], { available: true }, 1), false);
  assert.equal(providerHasSlot([worker], { available: true }, 3), true);
  assert.equal(providerHasSlot([worker], { available: true, existing: worker.id }, 1), true);
});

test('managed capacity applies across projects without allocating credential homes', async (t) => {
  const fixture = new CapacityFixture(t);
  const workers = Array.from({ length: 5 }, () => fixture.receipt());
  for (const worker of workers) await fixture.offer(worker);
  assert.deepEqual(
    fixture.starts,
    workers.slice(0, 3).map(({ id }) => id),
  );

  await fixture.offer(workers[3]!);
  const fourth = fixture.started(workers[3]!.id);
  fixture.depart(workers[0]!.id);
  await fourth;
  assert.deepEqual(
    fixture.active(),
    workers.slice(1, 4).map(({ id }) => id),
  );

  const fifth = fixture.started(workers[4]!.id);
  fixture.depart(workers[1]!.id);
  await fifth;
  assert.deepEqual(
    fixture.active(),
    workers.slice(2).map(({ id }) => id),
  );
});

test('reconnect counts previously running Hosts and recovers only the receipt that stopped', async (t) => {
  const fixture = new CapacityFixture(t, 2);
  const [first, second, waiting] = [fixture.receipt(), fixture.receipt(), fixture.receipt()];
  await fixture.offer(first);
  await fixture.offer(second);

  fixture.reconnect();
  await fixture.offer(waiting);
  await fixture.offer({ ...first, state: 'running' });
  assert.deepEqual(fixture.starts, [first.id, second.id]);

  const restarting = fixture.started(first.id);
  fixture.depart(first.id, false);
  await restarting;
  assert.deepEqual(fixture.starts, [first.id, second.id, first.id]);
  assert.deepEqual(fixture.active(), [first.id, second.id]);

  const refill = fixture.started(waiting.id);
  fixture.depart(second.id);
  await refill;
  assert.deepEqual(fixture.active(), [first.id, waiting.id]);
});

type Notice = {
  id: string;
  project: string;
  revision: string;
  parallel: true;
  state: 'queued' | 'running';
};

/** Keep simulated Docker state through launcher reconnects with independently controllable exits. */
class CapacityFixture {
  readonly starts: string[] = [];
  private readonly occupancy = new Map<string, boolean>();
  private readonly exits = new Map<string, Set<(clean: boolean) => void>>();
  private readonly arrivals = new Map<string, ReturnType<typeof completion>>();
  hosts: ReceiptHosts;

  /** Inject a controlled runtime so no Docker or credential paths are modified. */
  constructor(
    t: TestContext,
    private readonly capacity?: number,
  ) {
    this.hosts = this.connect();
    t.after(() => this.hosts.close());
  }

  /** Return a pending receipt for a distinct configured project. */
  receipt(): Notice {
    return {
      id: randomUUID(),
      project: randomUUID(),
      revision: assignment.revision,
      parallel: true,
      state: 'queued',
    };
  }

  /** Submit an offer while retaining Docker state independently of the connection. */
  offer(target: Notice) {
    return this.hosts.offer({ ...assignment, project: target.project }, target);
  }

  /** Replace the launcher without stopping any already occupied Docker slot. */
  reconnect() {
    this.hosts.close();
    this.hosts = this.connect();
  }

  /** Read currently executing receipts independently of watchers. */
  active() {
    return [...this.occupancy].flatMap(([id, running]) => (running ? [id] : []));
  }

  /** Publish a Host exit and keep its slot reserved when settlement was uncertain. */
  depart(id: string, clean = true) {
    assert.equal(this.occupancy.get(id), true);
    if (clean) this.occupancy.delete(id);
    else this.occupancy.set(id, false);
    for (const exit of this.exits.get(id) ?? []) exit(clean);
  }

  /** Wait for the next start of a receipt, including a recovery after reconnect. */
  started(id: string) {
    const next = completion();
    this.arrivals.set(id, next);
    return next.pending;
  }

  /** Compose the same scheduler with an inventory that outlives a connection. */
  private connect() {
    const runtime: ReceiptRuntime = {
      occupied: async () => [...this.occupancy].map(([id, running]) => ({ id, running })),
      available: async (request) => ({
        available: true,
        existing: this.occupancy.has(request) ? request : undefined,
      }),
      start: async (input) => this.start(hostAssignmentSchema.parse(input).request),
      wait: (id, signal) => this.wait(id, signal),
    };
    return new ReceiptHosts(runtime, () => this.capacity ?? hostConcurrency());
  }

  /** Preserve existing live workers and only record a start for a new process. */
  private start(id: string) {
    const alreadyRunning = this.occupancy.get(id) === true;
    if (!alreadyRunning) {
      this.occupancy.set(id, true);
      this.starts.push(id);
      const arrival = this.arrivals.get(id);
      this.arrivals.delete(id);
      arrival?.resolve();
    }
    return { id, name: id, alreadyRunning };
  }

  /** Watch a particular Docker process until exit or launcher disconnect. */
  private wait(id: string, signal: AbortSignal) {
    return new Promise<boolean>((resolve) => {
      const exits = this.exits.get(id) ?? new Set();
      const exit = (clean: boolean) => {
        exits.delete(exit);
        signal.removeEventListener('abort', abort);
        resolve(clean);
      };
      const abort = () => exit(true);
      this.exits.set(id, exits);
      exits.add(exit);
      signal.addEventListener('abort', abort, { once: true });
    });
  }
}

function completion() {
  let resolve!: () => void;
  const pending = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { resolve, pending };
}

test('a pending private check lends capacity and the same live Host must reacquire it', async (t) => {
  const fixture = new CapacityFixture(t, 1);
  const first = fixture.receipt(),
    other = fixture.receipt();
  await fixture.offer(first);
  await fixture.offer(other);
  assert.deepEqual(fixture.starts, [first.id]);
  const resume = await fixture.hosts.suspend(first.id);
  assert.deepEqual(fixture.starts, [first.id, other.id]);
  let continued = false;
  const waiting = resume().then(() => {
    continued = true;
  });
  await fixture.offer(fixture.receipt());
  assert(!continued);
  fixture.depart(other.id);
  await waiting;
  assert.deepEqual(fixture.starts, [first.id, other.id]);
});
