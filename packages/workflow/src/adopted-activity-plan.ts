import { withStewardContribution } from '../../execution/src/correction-turns.js';
import { isDeepStrictEqual } from 'node:util';
import { graphRevision } from './milestone-graph.js';
import { recordPosition } from './activity-repair.js';
import type { PlanningContext } from './assembly.js';
import type { Capture } from '../../architecture/src/index.js';
import { bindAssignmentSequence, type Milestone, type Plan } from '../../direction/src/index.js';
import type { TaskSession, WorkflowServices } from './services.js';

/** Refresh only the pending suffix after an approved capture changes the owner sequence. */
export function adoptedActivityPlan(
  capture: Capture,
  plan: Plan,
  completed: number,
  position: (id: string) => number,
  done?: ReadonlySet<string>,
) {
  const milestones = plan.milestones.map((milestone, index) => {
    if (index < completed || done?.has(milestone.id) || milestone.intent === undefined)
      return milestone;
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
    if (isDeepStrictEqual(before, after)) return milestone;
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
  done?: ReadonlySet<string>;
  node?: Milestone;
  positions: Map<string, number>;
}

/** Rebind pending activities once after adoption while preserving completed steps. */
export function currentPlan(session: TaskSession, { plan, completed, positions, done }: Cursor) {
  const next = adoptedActivityPlan(
    session.capture,
    plan,
    completed,
    (id) => positions.get(id) ?? 0,
    done,
  );
  if (next !== plan)
    session.record({ plan: next, graph: graphRevision(session, next, { kind: 'architecture' }) });
  return next;
}

/** Determine whether dispatch requires exclusive ownership of a shared verification amendment. */
export function verificationScope(
  { session, services }: Pick<PlanningContext, 'session' | 'services'>,
  plan: Plan,
  consumer: Milestone,
  done?: ReadonlySet<string>,
  supplier?: string,
  completed = 0,
) {
  const pending = plan.milestones
    .slice(completed)
    .filter((n) => n.id !== consumer.id && !done?.has(n.id) && (!supplier || n.id === supplier));
  return services.agent.verificationPrerequisite?.(session, consumer, pending);
}

/** Stage the narrow approval at the caller's cursor without completing or reordering its supplier. */
export async function prepareVerification(
  { services, session, signal }: PlanningContext,
  { plan, completed, positions, done, node }: Cursor,
  supplier?: string,
) {
  const consumer = node ?? plan.milestones[completed]!;
  const saved = session.history?.().findLast((e) => 'position' in e)?.verificationReview;
  if (saved?.requester && saved.requester !== consumer.id)
    throw Error('Verification review belongs to another assignment');
  const review =
    saved ?? verificationScope({ services, session }, plan, consumer, done, supplier, completed);
  if (!review) return false;
  if (plan.milestones.some((m) => m.id === review.stage.id))
    throw new Error('Verification review conflicts with an accepted assignment');
  if (!saved) {
    const start = positions.get(consumer.id) ?? 0;
    positions.set(consumer.id, Math.min(start, review.index));
    recordPosition(session, completed, positions, {
      done,
      verificationReview: { ...review, requester: consumer.id },
    });
  }
  await withStewardContribution(review.stage, () =>
    approveScope(services, session, review.stage, signal),
  );
  recordPosition(session, completed, positions, { done });
  return true;
}

/** Keep protected application inside the dispatched owner's clock, including re-entry after adoption. */
export class ProtectedPreparation {
  private prepared?: { node: Milestone; authority: Capture; plan: Plan };

  /** A changed plan, owner or authority must pass through the Host's approval boundary again. */
  async prepare(
    { session, services, signal, input }: PlanningContext,
    { node, plan }: Cursor & { node: Milestone },
  ) {
    const prior = this.prepared;
    if (prior?.node === node && prior.authority === session.capture && prior.plan === plan) return;
    if (input.guide || node.contract || node.catalogPaths)
      await approveScope(services, session, node, signal);
    this.prepared = { node, authority: session.capture, plan };
  }
}
