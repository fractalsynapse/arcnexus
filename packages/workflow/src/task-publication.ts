import { AgentActivityHold } from '../../agent/src/index.js';
import {
  PublicationCheckFailure,
  StagingBaseMoved,
  StagingCheckFailure,
} from '../../delivery/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import type { Candidate, Verdict } from '../../verification/src/index.js';
import { deliverAcceptedCandidate, prepareTaskWorkspace } from './assembly.js';
import { directionCheckRepair } from './candidate-repair.js';
import {
  StagingRepairRequired,
  stopped,
  type Observation,
  type StagingCorrection,
  type TaskOutcome,
  type TaskInput,
  type TaskSession,
  type WorkflowServices,
} from './services.js';

type RepairFinding = Pick<StagingRepairRequired, 'identity' | 'message' | 'evidence' | 'findings'>;
type RepairPublication = (
  finding: RepairFinding,
  staging?: StagingCorrection,
) => Promise<TaskOutcome | undefined>;

/** Keep retained provider facts and staging recovery separate from the engineering cursor. */
export class TaskPublication {
  private failure?: PublicationCheckFailure;
  private stale?: StagingBaseMoved;
  private landedFailure?: StagingCheckFailure;

  /** Bind publication to the admitted session and its existing verification services. */
  constructor(
    private readonly services: WorkflowServices,
    private readonly session: TaskSession,
    private readonly signal: AbortSignal,
    private readonly report: (event: Observation) => void,
    private readonly repair: RepairPublication,
  ) {}

  /** Reconcile retained publication before deciding whether engineering must be restored. */
  async resume() {
    try {
      return await this.services.delivery.resume?.(this.session, this.signal, this.report);
    } catch (error) {
      this.signal.throwIfAborted();
      if (error instanceof PublicationCheckFailure) this.failure = error;
      else if (error instanceof StagingBaseMoved) this.stale = error;
      else if (error instanceof StagingCheckFailure) this.landedFailure = error;
      else throw error;
    }
  }

  /** Preserve the checked workspace when initial staging preparation needs an owner repair. */
  async prepareWorkspace(input: TaskInput) {
    if (input.guide || input.contributor) return;
    try {
      await prepareTaskWorkspace(this.services, this.session, input, this.signal);
    } catch (error) {
      if (!input.stagingRecovery || !(error instanceof StagingRepairRequired)) throw error;
      return error;
    }
  }

  /** Reassemble a stale retained publication after restoring its exact issue workspace. */
  restore(repair?: StagingRepairRequired) {
    if (repair) throw repair;
    if (this.landedFailure) throw this.landedFailure;
    if (this.stale) return this.refresh(this.stale);
  }

  /** Preserve the landed effect and send only verified failed checks to Direction. */
  async recover(error: unknown, plan: Plan) {
    if (error instanceof StagingRepairRequired) return this.repair(error);
    if (!(error instanceof StagingCheckFailure)) throw error;
    const { commit, diagnosis, tree, identity, checks, evidence, message } = error;
    const correction = { failure: identity, tree, diagnosis };
    if (this.corrections().some((prior) => prior.tree === tree && prior.diagnosis === diagnosis))
      return stagingHold('Staging checks repeated the same failure', evidence);
    const prepare = this.services.execution.prepareStagingCorrection?.bind(this.services.execution);
    if (!prepare) return stagingHold('Staging repair preparation is unavailable', evidence);
    try {
      await prepare(this.session, commit, this.signal);
    } catch (error) {
      this.signal.throwIfAborted();
      if (error instanceof StagingRepairRequired) return this.repair(error, correction);
      return stagingHold(
        `Prepare the failed staging landing for repair: ${String(error)}`,
        evidence,
      );
    }
    const finding = directionCheckRepair(plan, { reason: message, evidence, identity, checks });
    return this.repair(finding, correction);
  }

  /** Read the committed correction identities from the original task's retained history. */
  private corrections() {
    return (this.session.history?.() ?? []).flatMap((event) =>
      'plan' in event && event.stagingCorrection ? [event.stagingCorrection] : [],
    );
  }

  /** Select the ordinary steward workflow after Direction accepts a landed correction. */
  get repairingLanding() {
    return this.corrections().length > 0;
  }

  /** Let the same issue and PR continue only after fresh verification for the new base. */
  async publish(candidate: Candidate, verdict: Extract<Verdict, { kind: 'accepted' }>) {
    if (candidate.unchanged && this.repairingLanding)
      return stagingHold(
        'The staging correction has no new candidate to verify',
        this.session.evidence,
      );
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

function stagingHold(reason: string, evidence: readonly string[] = []): TaskOutcome {
  return { kind: 'blocked', resume: 'staging', reason, evidence };
}
