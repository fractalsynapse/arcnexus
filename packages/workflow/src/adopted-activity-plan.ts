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
