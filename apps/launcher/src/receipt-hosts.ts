import { compareWorkflowOffers } from '../../../packages/coordination/src/workflow-priority.js';
import type { waitForContainer } from './docker-host-image.js';
import type { availableManagedHost, occupiedProviderHosts, startHost } from './host-runtime.js';
import type { ConfiguredHost, HostNotice } from './host-assignment.js';
import { hostConcurrency } from './settings.js';

type Offer = {
  capture: Extract<ConfiguredHost, { revision: string }>;
  target: HostNotice;
};

export interface ReceiptRuntime {
  available: (
    request: string,
    project: string,
    recoveryRevision?: string,
  ) => ReturnType<typeof availableManagedHost>;
  occupied: () => ReturnType<typeof occupiedProviderHosts>;
  start: (input: unknown) => ReturnType<typeof startHost>;
  wait: typeof waitForContainer;
  requestYield?(capture: Offer['capture'], background: HostNotice, focus: HostNotice): void;
  dispatch?<T>(effect: () => Promise<T>): Promise<T>;
}

/** Schedule one rolling pool for the provider and observe each worker's departure. */
export class ReceiptHosts {
  private readonly pending = new Map<string, Offer>();
  private readonly observed = new Map<string, Offer | undefined>();
  private readonly lifetime = new AbortController();
  private readonly suspended = new Map<
    string,
    { resolve?: () => void; reject?: (error: Error) => void }
  >();
  private changes = Promise.resolve();

  /** Use one capacity setting regardless of the projects or credential bindings offered. */
  constructor(
    private readonly runtime: ReceiptRuntime,
    private readonly concurrency = () => hostConcurrency(),
  ) {}

  /** Retain the platform ordering while waiting for a compatible slot. */
  offer(capture: Offer['capture'], target: HostNotice) {
    this.pending.set(target.id, { capture, target });
    return this.schedule();
  }

  /** Lend only the activation slot. Keep the database writer and receipt fence intact. */
  async suspend(id: string) {
    if (!this.observed.get(id) || this.suspended.has(id))
      throw new Error('No active provider slot to suspend');
    const claim: { resolve?: () => void; reject?: (error: Error) => void } = {};
    this.suspended.set(id, claim);
    try {
      await this.schedule();
    } catch (error) {
      this.suspended.delete(id);
      throw error;
    }
    return async (signal?: AbortSignal) => {
      if (this.suspended.get(id) !== claim || claim.resolve)
        throw new Error('Lost suspended provider slot');
      const resumed = new Promise<void>((resolve, reject) =>
        Object.assign(claim, { resolve, reject }),
      );
      const cancel = () => this.forget(id);
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
      try {
        await Promise.all([resumed, this.schedule()]);
      } finally {
        signal?.removeEventListener('abort', cancel);
      }
    };
  }

  /** Reject any blocked continuation when its Host exits. */
  private forget(id: string) {
    this.suspended.get(id)?.reject?.(new Error('Suspended Host departed'));
    this.suspended.delete(id);
  }

  /** Stop observing platform offers without stopping workers that already own an execution. */
  close() {
    this.lifetime.abort();
    this.pending.clear();
    for (const id of this.suspended.keys()) this.forget(id);
  }

  /** Serialize admission against local container occupancy and other launcher processes. */
  private schedule() {
    const next = () => this.startAvailable();
    const scheduled = this.changes.then(() => this.runtime.dispatch?.(next) ?? next());
    this.changes = scheduled.catch(() => {});
    return scheduled;
  }

  /** Keep queued work while a running or interrupted Host owns the provider slot. */
  private async startAvailable() {
    if (this.suspended.size) {
      const inventory = await this.runtime.occupied();
      for (const [id, claim] of this.suspended) {
        if (!inventory.some((host) => host.id === id && host.running)) this.forget(id);
        else if (claim.resolve && this.active(inventory).length < this.concurrency()) {
          this.suspended.delete(id);
          claim.resolve();
        }
      }
    }
    for (const offer of [...this.pending.values()].sort((left, right) =>
      compareWorkflowOffers(left.target, right.target),
    )) {
      if (this.lifetime.signal.aborted) return;
      try {
        await this.launch(offer);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
      }
    }
  }

  /** Keep unsettled exits charged until their receipt is recovered. */
  private active(hosts: Awaited<ReturnType<ReceiptRuntime['occupied']>>) {
    return hosts.filter((host) => !host.running || !this.suspended.has(host.id));
  }

  /** Reuse a receipt's reserved slot, or give free capacity to the next runnable offer. */
  private async launch(offer: Offer) {
    const { target, capture } = offer;
    const occupied = await this.runtime.occupied();
    const recovery = target.stagingRecovery;
    const slot = await this.runtime.available(
      target.id,
      target.project,
      recovery ? target.revision : undefined,
    );
    if (this.lifetime.signal.aborted) return;
    for (const host of occupied) if (host.running) this.followExit(host.id);
    if (slot.existing && this.suspended.has(slot.existing)) return;
    if (!providerHasSlot(this.active(occupied), slot, this.concurrency())) {
      if (slot.available) this.requestBoundaryYield(target, occupied);
      return;
    }
    const launched = await this.runtime.start({
      ...capture,
      request: target.id,
      parallel: Boolean(target.parallel),
      stagingRecovery: recovery,
    });
    if (
      this.pending.get(target.id) === offer &&
      (!launched.alreadyRunning || target.state !== 'queued')
    )
      this.pending.delete(target.id);
    this.followExit(launched.id, offer);
    if (!launched.alreadyRunning) reportLaunch(target, launched);
  }

  /** Nominate only a running same-project Refine receipt on this saturated provider. */
  private requestBoundaryYield(
    target: HostNotice,
    occupied: Awaited<ReturnType<ReceiptRuntime['occupied']>>,
  ) {
    if (target.state !== 'queued' || target.priority !== 'focused') return;
    for (const active of occupied) {
      const running = this.observed.get(active.id);
      if (
        !active.running ||
        running?.target.project !== target.project ||
        running.target.priority !== 'background' ||
        !running.target.yieldable
      )
        continue;
      this.runtime.requestYield?.(running.capture, running.target, target);
      break;
    }
  }

  /** Recover a departed worker's own receipt even if no other assignment is waiting. */
  private followExit(id: string, offer?: Offer) {
    const observing = this.observed.has(id);
    if (offer || !observing) this.observed.set(id, offer);
    if (observing) return;
    const { signal } = this.lifetime;
    void this.runtime
      .wait(id, signal)
      .then((clean) => {
        const retained = this.observed.get(id);
        this.forget(id);
        this.observed.delete(id);
        if (signal.aborted) return;
        if (!clean && retained && !this.pending.has(retained.target.id))
          this.pending.set(retained.target.id, retained);
        return this.schedule();
      })
      .catch((error: unknown) => {
        this.forget(id);
        this.observed.delete(id);
        if (!signal.aborted) console.error(error instanceof Error ? error.message : String(error));
      });
  }
}

/** Credit a live or unsettled worker's slot to the exact continuation that owns it. */
export function providerHasSlot(
  occupied: Awaited<ReturnType<ReceiptRuntime['occupied']>>,
  slot: { available: boolean; existing?: string },
  concurrency: number,
) {
  return (
    slot.available &&
    (occupied.length < concurrency || occupied.some(({ id }) => id === slot.existing))
  );
}

function reportLaunch(target: HostNotice, launched: Awaited<ReturnType<typeof startHost>>) {
  console.log(
    JSON.stringify({ ...target, receipt: target.id, id: launched.id, name: launched.name }),
  );
}
