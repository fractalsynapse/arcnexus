import {
  decodeAdmittedDirectorResponse,
  DirectorResponseError,
  scheduledSupplier,
  validateCorrection,
  validatePlan,
  validateRevision,
  type ConfirmedCheckpointAdvance,
  type DirectionResult,
  type Milestone,
  type Plan,
  type RevisionFeedback,
  type StandingGoalEvidence,
} from '../../direction/src/index.js';
import type { Capture } from '../../architecture/src/index.js';
import { stopped, type TaskSession, type WorkflowServices } from './services.js';

/** Correct a malformed Director response while distinct validation findings make progress. */
export async function recoverPlanResponse(
  propose: () => Promise<unknown>,
  validate: (response: unknown) => DirectionResult,
  repair: (diagnostic: string) => Promise<unknown>,
  signal: AbortSignal,
  evidence: readonly string[],
) {
  const seen = new Set<string>();
  let request = propose;
  while (true) {
    try {
      const response = await request();
      signal.throwIfAborted();
      return validate(response);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof DirectorResponseError)) throw error;
      if (seen.has(error.identity))
        return stopped(
          'blocked',
          `Director repeated an unchanged validation finding: ${error.message}`,
          evidence,
        );
      seen.add(error.identity);
      request = () => repair(error.message);
    }
  }
}

/** Keep supplier sequencing attached to the accepted plan and captured completion cursor. */
export function planCheckpoint(
  prior: Plan | undefined,
  plan: Plan,
  reason: RevisionFeedback | undefined,
  completed: number,
  positions: ReadonlyMap<string, number>,
  capture?: Capture,
) {
  if (!prior || reason?.kind !== 'supplier') return { plan };
  const milestone = scheduledSupplier(prior, plan, reason, completed, positions, capture);
  return milestone
    ? { plan, supplier: { milestone, request: reason } }
    : stopped(
        'blocked',
        `The Director must schedule runnable supplier work for ${reason.owner} before ${reason.requester}`,
        reason.evidence,
      );
}

/** Keep the accepted ID and prerequisites, using the confirmed producer commit for one edge. */
export function placeCheckpointSupplier(
  plan: Plan,
  supplier: Milestone,
  position: number,
  revision: string,
) {
  const milestones = plan.milestones.filter(({ id }) => id !== supplier.id);
  milestones.splice(position, 0, { ...supplier, checkpoint: revision });
  return { ...plan, milestones };
}

export interface PlanBoundary {
  session: TaskSession;
  execution: WorkflowServices['execution'];
  guide?: string;
  plan?: Plan;
  completed: number;
  positions: ReadonlyMap<string, number>;
}

/** Admit only plans whose checkpoints and pending changes match captured authority. */
export function validateWorkflowPlan(
  proposed: Plan,
  scope: PlanBoundary,
  reason?: RevisionFeedback,
  advance?: ConfirmedCheckpointAdvance,
): DirectionResult {
  const { session, execution, guide, completed, positions } = scope;
  try {
    const plan = guide ? (execution.bindAssignments?.(session, proposed) ?? proposed) : proposed;
    validatePlan(session.capture, plan, completed);
    if (guide) execution.validateAssignments?.(session, plan);
    else if (plan.milestones.some(({ handoff, checkpoint }) => handoff || checkpoint))
      throw new Error('Interface checkpoints require an exact approved architecture assignment');
    if (scope.plan) validateRevision(scope.plan, plan, completed, positions, advance);
    if (reason?.kind === 'rejection')
      validateCorrection(plan, completed, reason.findings, session.capture);
    return { kind: 'plan', plan };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new DirectorResponseError(error.message, { cause: error });
  }
}

/** Decode only host-bound replies and verify any admitted plan against its actual assignment. */
export function validateWorkflowResponse(
  response: unknown,
  scope: PlanBoundary,
  standing?: StandingGoalEvidence,
  reason?: RevisionFeedback,
): DirectionResult {
  scope.session.signal?.throwIfAborted();
  const result = decodeAdmittedDirectorResponse(response, standing);
  return result.kind === 'plan' ? validateWorkflowPlan(result.plan, scope, reason) : result;
}
