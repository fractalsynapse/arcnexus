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
  dispatch?<T>(effect: () => Promise<T>): Promise<T>;
}

/** Schedule one rolling pool for the provider and observe each worker's departure. */
export class ReceiptHosts {
  private readonly pending = new Map<string, Offer>();
  private readonly observed = new Map<string, Offer | undefined>();
  private readonly lifetime = new AbortController();
  private changes = Promise.resolve();

  /** Use one capacity setting regardless of the projects or credential bindings offered. */
  constructor(
    private readonly runtime: ReceiptRuntime,
    private readonly concurrency = () => hostConcurrency(),
  ) {}

  /** Preserve arrival order until a safe local slot is available. */
  offer(capture: Offer['capture'], target: HostNotice) {
    this.pending.set(target.id, { capture, target });
    return this.schedule();
  }

  /** Stop observing platform offers without stopping workers that already own an execution. */
  close() {
    this.lifetime.abort();
    this.pending.clear();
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
    for (const offer of this.pending.values()) {
      if (this.lifetime.signal.aborted) return;
      try {
        await this.launch(offer);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
      }
    }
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
    if (!providerHasSlot(occupied, slot, this.concurrency())) return;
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
        this.observed.delete(id);
        if (signal.aborted) return;
        if (!clean && retained && !this.pending.has(retained.target.id))
          this.pending.set(retained.target.id, retained);
        return this.schedule();
      })
      .catch((error: unknown) => {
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
