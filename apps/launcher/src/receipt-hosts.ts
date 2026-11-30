import { waitForContainer } from './docker-host-image.js';
import { availableReceiptHost, startHost } from './host-runtime.js';
import type { HostAssignment, HostNotice } from './host-assignment.js';

type Offer = {
  capture: HostAssignment;
  target: HostNotice & { id: string };
  credentials: readonly string[];
};

interface ReceiptRuntime {
  available: typeof availableReceiptHost;
  start: typeof startHost;
  wait: typeof waitForContainer;
}

/** Lease local capacity for each outstanding gateway receipt and observe each worker's departure. */
export class ReceiptHosts {
  private readonly pending = new Map<string, Offer>();
  private readonly observed = new Map<string, Offer | undefined>();
  private readonly lifetime = new AbortController();
  private changes = Promise.resolve();

  /** Bind Docker-backed assignment and process observation through one lifecycle. */
  constructor(
    private readonly runtime: ReceiptRuntime = {
      available: availableReceiptHost,
      start: startHost,
      wait: waitForContainer,
    },
  ) {}

  /** Preserve work until a safe local slot is available. */
  offer(capture: HostAssignment, target: Offer['target'], credentials: readonly string[]) {
    if (!credentials.length) {
      console.error('No independently authenticated Codex homes for hosted receipt ' + target.id);
      return;
    }
    this.pending.set(target.id, { capture, target, credentials });
    return this.schedule();
  }

  /** Stop observing platform offers without stopping workers that already own an execution. */
  close() {
    this.lifetime.abort();
    this.pending.clear();
  }

  /** Serialize slot selection so two notices cannot lease the same credential. */
  private schedule() {
    const scheduled = this.changes.then(() => this.startAvailable());
    this.changes = scheduled.catch(() => {});
    return scheduled;
  }

  /** Keep queued work when the previous Host is still exiting after relinquishing its claim. */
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

  /** Select the claimed credential and follow the exact launched process. */
  private async launch(offer: Offer) {
    const { capture, target, credentials } = offer;
    const slot = await this.runtime.available(credentials, target.id);
    if (this.lifetime.signal.aborted) return;
    if (!slot.credentials) {
      for (const id of slot.running) this.followExit(id);
      if (!slot.running.length)
        console.error('No available authenticated Codex home for hosted receipt ' + target.id);
      return;
    }
    const launched = await this.runtime.start(
      {
        ...capture,
        credentials: slot.credentials,
        seedCredentials: target.parallel ? undefined : capture.seedCredentials,
        request: target.id,
        parallel: Boolean(target.parallel),
      },
      true,
    );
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

function reportLaunch(target: Offer['target'], launched: Awaited<ReturnType<typeof startHost>>) {
  console.log(
    JSON.stringify({ ...target, receipt: target.id, id: launched.id, name: launched.name }),
  );
}
