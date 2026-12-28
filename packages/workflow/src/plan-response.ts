import {
  decodeAdmittedDirectorResponse,
  validateCorrection,
  validatePlan,
  validateRevision,
  DirectorResponseError,
  scheduledSupplier,
  type DirectionResult,
  type Plan,
  type StandingGoalEvidence,
  type RevisionFeedback,
} from '../../direction/src/index.js';
import type { PlanningContext } from './assembly.js';
import type { Cursor } from './adopted-activity-plan.js';
import { graphRevision, preserveAccepted } from './milestone-graph.js';
import type { TaskSession } from './services.js';
import { stopped } from './services.js';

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
      return validate(await request());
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
  session: TaskSession,
  cursor: Cursor,
  plan: Plan,
  reason?: RevisionFeedback,
) {
  const { plan: prior, completed, positions } = cursor;
  if (!prior || reason?.kind !== 'supplier')
    return { plan, graph: graphRevision(session, plan, reason) };
  const { capture } = session;
  const done = cursor.done;
  const milestone = scheduledSupplier(prior, plan, reason, completed, positions, capture, done);
  if (milestone) {
    const linked = done?.has(milestone) ? plan : linkSupplier(plan, reason.requester, milestone);
    return {
      plan: linked,
      graph: graphRevision(session, linked, reason),
      supplier: { milestone, request: reason },
    };
  }
  return stopped(
    'blocked',
    `The Director must schedule runnable supplier work for ${reason.owner} before ${reason.requester}`,
    reason.evidence,
  );
}

/** Check proposal shape, plan rules and preservation of any already accepted work. */
export function validateProposal(
  context: PlanningContext,
  cursor: Cursor,
  response: unknown,
  standing?: StandingGoalEvidence,
  reason?: RevisionFeedback,
): DirectionResult {
  context.signal.throwIfAborted();
  const result = decodeAdmittedDirectorResponse(response, standing);
  if (result.kind !== 'plan') return result;
  try {
    validatePlan(context.session.capture, result.plan, cursor.completed);
    if (context.input.guide)
      context.services.execution.validateAssignments?.(context.session, result.plan);
    if (cursor.plan) preserveAccepted(cursor.plan, result.plan, cursor.done!);
    if (cursor.plan) validateRevision(cursor.plan, result.plan, cursor.completed, cursor.positions);
    if (reason?.kind === 'rejection')
      validateCorrection(result.plan, cursor.completed, reason.findings, context.session.capture);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new DirectorResponseError(error.message, { cause: error });
  }
  return result;
}

/** Ordering alone cannot stop the requester and its new supplier running simultaneously. */
function linkSupplier(plan: Plan, requester: string, supplier: string): Plan {
  return {
    ...plan,
    milestones: plan.milestones.map((node) =>
      node.id !== requester || node.dependsOn?.includes(supplier)
        ? node
        : { ...node, dependsOn: [...(node.dependsOn ?? []), supplier] },
    ),
  };
}
