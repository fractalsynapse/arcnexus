import type { waitForContainer } from './docker-host-image.js';
import type { availableReceiptHost, occupiedProviderHosts, startHost } from './host-runtime.js';
import type { HostAssignment, HostNotice } from './host-assignment.js';
import { hostConcurrency } from './settings.js';

type Offer = {
  capture: HostAssignment;
  target: HostNotice;
  credentials: readonly string[];
  staged: boolean;
};

export interface ReceiptRuntime {
  available(
    credentials: readonly string[],
    request: string | undefined,
    project: string,
    capture: HostAssignment,
  ): Promise<Awaited<ReturnType<typeof availableReceiptHost>> & { managed?: boolean }>;
  occupied: () => ReturnType<typeof occupiedProviderHosts>;
  start: typeof startHost;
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
  offer(
    capture: HostAssignment,
    target: HostNotice,
    credentials: readonly string[],
    staged = true,
  ) {
    if (!capture.appServer && !credentials.length) {
      console.error('No independently authenticated Codex homes for hosted receipt ' + target.id);
      return;
    }
    this.pending.set(offerKey(target), { capture, target, credentials, staged });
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
    const { target, credentials } = offer;
    const occupied = await this.runtime.occupied();
    const slot = await this.runtime.available(
      credentials,
      target.id,
      target.project,
      offer.capture,
    );
    if (this.lifetime.signal.aborted) return;
    for (const host of occupied) if (host.running) this.followExit(host.id);
    if (!slot.managed && !slot.credentials) {
      if (!slot.running.length)
        console.error('No available authenticated Codex home for hosted receipt ' + target.id);
      return;
    }
    if (!providerHasSlot(occupied, slot, this.concurrency())) return;
    const launched = await this.runtime.start(launchBinding(offer, slot.credentials), offer.staged);
    const key = offerKey(target);
    if (
      this.pending.get(key) === offer &&
      (!target.id || !launched.alreadyRunning || target.state !== 'queued')
    )
      this.pending.delete(key);
    this.followExit(launched.id, target.id ? offer : undefined);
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
        if (!clean && retained && !this.pending.has(offerKey(retained.target)))
          this.pending.set(offerKey(retained.target), retained);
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
  slot: { credentials?: string; existing?: string; managed?: boolean },
  concurrency: number,
) {
  return (
    Boolean(slot.managed || slot.credentials) &&
    (occupied.length < concurrency || occupied.some(({ id }) => id === slot.existing))
  );
}

function offerKey(target: HostNotice) {
  return target.id ?? target.project;
}

function launchBinding({ capture, target }: Offer, credentials?: string) {
  return {
    ...capture,
    credentials,
    seedCredentials: target.parallel ? undefined : capture.seedCredentials,
    request: target.id,
    parallel: target.id ? Boolean(target.parallel) : undefined,
  };
}

function reportLaunch(target: HostNotice, launched: Awaited<ReturnType<typeof startHost>>) {
  console.log(
    JSON.stringify({ ...target, receipt: target.id, id: launched.id, name: launched.name }),
  );
}
