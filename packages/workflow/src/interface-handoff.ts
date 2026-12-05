import type { Milestone, RevisionFeedback } from '../../direction/src/index.js';
import {
  placeCheckpointSupplier,
  validateWorkflowPlan,
  type PlanBoundary,
} from './plan-response.js';
import { stopped } from './services.js';

type Request = Extract<RevisionFeedback, { kind: 'supplier' }>;

/** Satisfy a preapproved dependency against a checkpoint without inventing new work. */
export function interfaceHandoff(scope: PlanBoundary, request: Request, activity: string) {
  const { guide, plan, completed } = scope;
  if (!guide || !plan) return;
  const pending = plan.milestones.slice(completed + 1);
  const supplier = pending.find(({ id }) => id === request.milestone);
  if (
    plan.milestones[completed]?.id === request.requester &&
    supplier &&
    supplier.handoff?.from === request.requester &&
    supplier.handoff.activity === activity
  )
    return orderedHandoff(scope, supplier, request);
  const dependent = pending.find(
    ({ owner, dependsOn }) => owner === request.owner && dependsOn?.includes(request.requester),
  );
  if (dependent)
    return stopped(
      'blocked',
      `Supplier ${dependent.id} already depends on ${request.requester}. Approve an interface checkpoint for this handoff.`,
      request.evidence,
    );
  if (request.failedCheck)
    return stopped(
      'blocked',
      `Required check ${request.failedCheck.id} needs an unplanned contribution from ${request.owner}: ${request.reason}`,
      [request.failedCheck.log, ...request.evidence],
    );
}

function orderedHandoff(scope: PlanBoundary, supplier: Milestone, request: Request) {
  try {
    const { execution, session } = scope;
    if (!execution.confirmHandoff)
      throw new Error('Interface checkpoint verification is unavailable');
    const revision = execution.confirmHandoff(session, supplier);
    const proposed = placeCheckpointSupplier(scope.plan!, supplier, scope.completed, revision);
    const advance =
      supplier.checkpoint && supplier.checkpoint !== revision
        ? { id: supplier.id, previous: supplier.checkpoint, revision }
        : undefined;
    const plan = validateWorkflowPlan(proposed, scope, request, advance);
    if (plan.kind !== 'plan') throw new Error('Interface checkpoint did not produce a plan');
    return { plan: plan.plan };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return stopped('blocked', error.message, request.evidence);
  }
}
