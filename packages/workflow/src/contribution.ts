import { unmeasured } from './services.js';
import { executesStep, type Milestone } from '../../direction/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import type { PlanningContext } from './assembly.js';
import type { DirectionRepairVerification } from './candidate-repair.js';
import {
  startActivity,
  prepareVerification,
  type ProtectedPreparation,
  type Cursor,
} from './adopted-activity-plan.js';
import {
  assignmentStart,
  type ActivityCheckpoint,
  type Observation,
  type TaskOutcome,
} from './services.js';
import { retainedActivityCheck, activityCheckpoint } from './activity-repair.js';
import type { MilestoneClosure } from './services.js';

/** Read-only, planning and trusted preparation work have no engineering branch to integrate. */
function openWork(
  { services, session, input, signal: lifetime }: PlanningContext,
  milestone: Milestone,
) {
  const component = session.capture.components[milestone.owner];
  const flow = component?.activityFlow;
  const amendment =
    milestone.contribution && flow?.sequences?.[milestone.contribution]?.contractOnly;
  const scope =
    input.planning ||
    input.inbox ||
    milestone.catalogPaths ||
    amendment ||
    !milestone.steps.some((s) => executesStep(milestone, s))
      ? undefined
      : services.delivery.contribution?.(session, milestone, lifetime);
  return {
    deliveryConflict: scope?.deliveryConflict,
    release: scope?.release,
    run: <T>(work: () => Promise<T>) => (scope ? scope.run(work) : work()),
    integrate: (signal: AbortSignal) => scope?.integrate(signal),
  };
}

/** Join both effects before closing the milestone, retaining any failed integration for local repair. */
async function finishContribution(
  { services, session, signal }: PlanningContext,
  work: ReturnType<typeof openWork>,
  node: Milestone,
) {
  const reflect = async () => services.reflect?.(session, 'completed', signal, node.id);
  const measure = session.measure?.bind(session) ?? unmeasured;
  const [integration, reflection] = await Promise.allSettled([
    measure('integration', async () => work.integrate(signal)),
    measure('reflection', () => work.run(reflect)),
  ]);
  if (integration.status === 'rejected') throw integration.reason;
  if (reflection.status === 'rejected') throw reflection.reason;
  signal.throwIfAborted();
  const result = integration.value;
  if (result?.kind === 'conflict') return conflict(node, result.diagnostic, session);
  await work.release?.(signal);
  return {
    id: node.id,
    owner: node.owner,
    ...(result && { checkpoint: result.head }),
  } satisfies MilestoneClosure;
}

function conflict(node: Milestone, reason: string, session: PlanningContext['session']) {
  const flow = session.capture.components[node.owner]!.activityFlow;
  const activity = flow.verification?.after ?? flow.sequence.at(-1)!;
  const index = node.steps.findIndex((s) => s.activity === activity);
  return activityCheckpoint(node, index, activity, {
    kind: 'repair',
    activity,
    reason,
    input: textDigest(reason),
    evidence: session.evidence ?? [],
  });
}

interface Progress {
  start: number;
  position: number;
  report(observation: Observation): void;
  completed(record: ActivityCheckpoint): Promise<TaskOutcome | undefined>;
}

/** Apply only completed steps in the scoped checkout. Return other decisions to task authority. */
async function executeSteps(
  context: PlanningContext,
  node: Milestone,
  progress: Progress,
): Promise<ActivityCheckpoint | TaskOutcome | { verified: true } | undefined> {
  const { session, services, signal } = context;
  const authority = session.capture;
  const { start, position } = progress;
  const recheck = retainedActivityCheck(services, session, position, start);
  for (const [index, step] of node.steps.entries()) {
    if (!executesStep(node, step)) continue;
    signal.throwIfAborted();
    const result =
      index < start
        ? await recheck?.(node, step.activity, signal)
        : await activate(context, node, step.activity, progress);
    if (!result) continue;
    const record = activityCheckpoint(node, index, step.activity, result);
    await services.execution.checkpoint?.(session, record, signal);
    signal.throwIfAborted();
    if (result.kind !== 'completed') return record;
    const interrupted = await progress.completed(record);
    if (interrupted || session.capture !== authority) return interrupted;
  }
  return services.execution.completeAssignment?.(session, node) ?? { verified: true };
}

function activate(
  context: PlanningContext,
  node: Milestone,
  activity: ActivityCheckpoint['step'],
  progress: Progress,
) {
  const { services, session, input, signal } = context;
  progress.report(assignmentStart(node, activity));
  return input.planning
    ? services.planner!.apply(session, signal)
    : startActivity(services, session, node, activity, signal);
}

/** On recovery resume the recorded repair instead of issuing a second identical rewind. */
function incomingRepair(
  reason: string | undefined,
  session: PlanningContext['session'],
  node: Milestone,
) {
  if (!reason) return;
  const recorded = session
    .history?.()
    .some(
      (e) =>
        'position' in e && e.repair?.milestone === node.id && e.repair.input === textDigest(reason),
    );
  if (!recorded) return conflict(node, reason, session);
}

/** Fence setup, steward work and joint closure against the assignment's original authority. */
export async function runContribution(
  context: PlanningContext,
  cursor: Cursor & { node: Milestone },
  preparation: ProtectedPreparation,
  checks: DirectionRepairVerification,
  actions: Pick<Progress, 'report' | 'completed'>,
) {
  const { session } = context;
  const { plan, node, positions } = cursor;
  if (await prepareVerification(context, cursor)) return;
  const initial = session.capture;
  await preparation.prepare(context, cursor);
  if (initial !== session.capture) return;
  const work = openWork(context, node);
  const repair = incomingRepair(work.deliveryConflict, session, node);
  if (repair) return repair;
  const position = plan.milestones.indexOf(node);
  const result = await work.run(() =>
    executeSteps(context, node, { ...actions, start: positions.get(node.id) ?? 0, position }),
  );
  if (!result || 'kind' in result || 'milestone' in result) return result;
  const verification = await checks.verify(plan, position + 1);
  if (verification) return verification.outcome;
  return finishContribution(context, work, node);
}
