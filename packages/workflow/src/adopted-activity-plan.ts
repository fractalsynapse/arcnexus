import { recordPosition } from './activity-repair.js';
import type { PlanningContext } from './assembly.js';
import { withStewardContribution } from '../../execution/src/index.js';
import type { Capture } from '../../architecture/src/index.js';
import { bindAssignmentSequence, type Milestone, type Plan } from '../../direction/src/index.js';
import type { TaskSession, WorkflowServices } from './services.js';

/** Refresh only the pending suffix after an approved capture changes the owner sequence. */
export function adoptedActivityPlan(
  capture: Capture,
  plan: Plan,
  completed: number,
  position: (id: string) => number,
) {
  const milestones = plan.milestones.map((milestone, index) => {
    if (index < completed || milestone.intent === undefined) return milestone;
    const next = bindAssignmentSequence(capture, {
      ...milestone,
      intent: milestone.intent,
      dependsOn: milestone.dependsOn ?? [],
    });
    const before = milestone.steps.map(({ activity }) => activity);
    const after = next.steps.map(({ activity }) => activity);
    const cursor = position(milestone.id);
    if (before.slice(0, cursor).some((activity, index) => after[index] !== activity))
      throw new Error(`Approved flow changes completed activities for ${milestone.id}`);
    if (
      before.length === after.length &&
      before.every((activity, index) => after[index] === activity)
    )
      return milestone;
    return { ...next, steps: [...milestone.steps.slice(0, cursor), ...next.steps.slice(cursor)] };
  });
  return milestones.every((milestone, index) => milestone === plan.milestones[index])
    ? plan
    : { ...plan, milestones };
}

/** Select the Host gate or the steward through the activity's captured executor. */
export async function startActivity(
  { agent, execution }: WorkflowServices,
  session: TaskSession,
  milestone: Milestone,
  activity: string,
  signal: AbortSignal,
) {
  const held = await execution.prepareActivity?.(session, milestone, activity, signal);
  if (held) return held;
  const mapping = session.capture.components[milestone.owner]?.activities[activity];
  if (mapping?.executor !== 'host') return agent.execute(session, milestone, activity, signal);
  if (!execution.hostActivity)
    throw new Error(`Host activity is unavailable: ${milestone.owner}/${activity}`);
  return execution.hostActivity(session, milestone, activity, signal);
}

/** A requested contract gate must be available before the first ordinary activity. */
export async function approveScope(
  { agent }: WorkflowServices,
  session: TaskSession,
  milestone: Milestone,
  signal: AbortSignal,
) {
  if ((milestone.contract || milestone.catalogPaths) && !agent.approveProtectedChanges)
    throw new Error('Contract approval service unavailable');
  await agent.approveProtectedChanges?.(session, milestone, signal);
}

export interface Cursor {
  plan: Plan;
  completed: number;
  positions: Map<string, number>;
}

/** Rebind pending activities once after adoption while preserving completed steps. */
export function currentPlan(session: TaskSession, { plan, completed, positions }: Cursor) {
  const next = adoptedActivityPlan(
    session.capture,
    plan,
    completed,
    (id) => positions.get(id) ?? 0,
  );
  if (next !== plan) session.record({ plan: next });
  return next;
}

/** Stage the narrow approval at the caller's cursor without completing or reordering its supplier. */
export async function prepareVerification(
  { services, session, signal }: PlanningContext,
  { plan, completed, positions }: Cursor,
  supplier?: string,
) {
  const consumer = plan.milestones[completed]!;
  const pending = plan.milestones.slice(completed + 1);
  const saved = session.history?.().findLast((e) => 'position' in e)?.verificationReview;
  const review =
    saved ??
    services.agent.verificationPrerequisite?.(
      session,
      consumer,
      supplier ? pending.filter((m) => m.id === supplier) : pending,
    );
  if (!review) return false;
  if (plan.milestones.some((m) => m.id === review.stage.id))
    throw new Error('Verification review conflicts with an accepted assignment');
  if (!saved) {
    const start = positions.get(consumer.id) ?? 0;
    positions.set(consumer.id, Math.min(start, review.index));
    recordPosition(session, completed, positions, undefined, review);
  }
  await withStewardContribution(review.stage, () =>
    approveScope(services, session, review.stage, signal),
  );
  recordPosition(session, completed, positions);
  return true;
}
