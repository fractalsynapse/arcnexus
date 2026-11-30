import { AgentActivityHold } from '../../agent/src/index.js';
import { PublicationCheckFailure, StagingBaseMoved } from '../../delivery/src/index.js';
import type { Candidate, Verdict } from '../../verification/src/index.js';
import { deliverAcceptedCandidate } from './assembly.js';
import {
  StagingRepairRequired,
  stopped,
  type Observation,
  type TaskSession,
  type WorkflowServices,
} from './services.js';

/** Keep retained provider facts and staging recovery separate from the engineering cursor. */
export class TaskPublication {
  private failure?: PublicationCheckFailure;
  private stale?: StagingBaseMoved;

  /** Bind publication to the admitted session and its existing verification services. */
  constructor(
    private readonly services: WorkflowServices,
    private readonly session: TaskSession,
    private readonly signal: AbortSignal,
    private readonly report: (event: Observation) => void,
  ) {}

  /** Reconcile retained publication before deciding whether engineering must be restored. */
  async resume() {
    try {
      return await this.services.delivery.resume?.(this.session, this.signal, this.report);
    } catch (error) {
      this.signal.throwIfAborted();
      if (error instanceof PublicationCheckFailure) this.failure = error;
      else if (error instanceof StagingBaseMoved) this.stale = error;
      else throw error;
    }
  }

  /** Reassemble a stale retained publication after restoring its exact issue workspace. */
  restore() {
    if (this.stale) return this.refresh(this.stale);
  }

  /** Let the same issue and PR continue only after fresh verification for the new base. */
  async publish(candidate: Candidate, verdict: Extract<Verdict, { kind: 'accepted' }>) {
    try {
      return await deliverAcceptedCandidate(
        this.services,
        this.session,
        candidate,
        verdict,
        this.signal,
        this.report,
      );
    } catch (error) {
      this.signal.throwIfAborted();
      if (error instanceof StagingBaseMoved) return this.refresh(error);
      if (!(error instanceof PublicationCheckFailure)) throw error;
      if (this.failure?.identity === error.identity)
        return stopped('blocked', error.message, error.evidence);
      this.failure = error;
    }
  }

  /** Return the stale candidate to native preparation and preserve a named hold on failure. */
  private async refresh(change: StagingBaseMoved) {
    const { execution } = this.services;
    if (!execution.refreshStaging) return stopped('blocked', change.message, change.evidence);
    this.report({
      phase: 'delivery',
      message: 'Staging advanced. Preparing the same issue for fresh checks and independent review',
      evidence: change.evidence,
    });
    try {
      await execution.refreshStaging(this.session, change.expected, change.observed, this.signal);
    } catch (error) {
      this.signal.throwIfAborted();
      if (error instanceof StagingRepairRequired) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      const evidence =
        error instanceof AgentActivityHold
          ? [...change.evidence, ...error.evidence]
          : change.evidence;
      return stopped('blocked', `Prepare the retained staging candidate: ${reason}`, evidence);
    }
  }
}
