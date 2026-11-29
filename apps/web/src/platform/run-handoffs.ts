import type { RunHandoff } from '../../../../packages/ui/src/index.js';
import type { TimelineFrame } from './timeline-stream.js';
import {
  actorRole,
  observation,
  observationPosition,
  type ObservationPosition,
  type RunObservation,
} from './run-observation.js';
import { displayName } from './display-name.js';

export type RecordedHandoff = RunHandoff &
  ObservationPosition & {
    includesChildRuns?: boolean;
    milestones?: readonly string[];
    components?: readonly string[];
    activityIDs?: readonly string[];
    slot?: string;
    until?: string;
    reason?: string;
  };

/** Read handoffs from journaled decisions and accepted plans, including local repairs. */
export function runHandoffs(frames: readonly TimelineFrame[]) {
  const tasks = new Map<string, TaskRoutes>();
  const handoffs: RecordedHandoff[] = [];
  for (const frame of frames) {
    const record = observation(frame);
    const position = observationPosition(frame);
    const task = position.taskID ?? position.scope;
    let state = tasks.get(task);
    if (!state) tasks.set(task, (state = new TaskRoutes()));
    const route = state.observe(record, position.id);
    if (route) handoffs.push(state.register({ ...route, ...position }));
  }
  return handoffs;
}

type Route = Omit<RecordedHandoff, keyof ObservationPosition>;
type Worker = { id: string; actor: NonNullable<RunObservation['nativeStarted']> };
type Supplier = NonNullable<RunObservation['supplier']>;

/** Keep attribution and route windows with the task that survives activity resumes. */
class TaskRoutes {
  private readonly owners = new Map<string, string>();
  private readonly requests = new Map<string, Worker>();
  private readonly suppliers = new Map<string, Supplier>();
  private readonly open = new Map<string, RecordedHandoff>();
  private worker?: Worker;

  /** Project one actual routing transition and capture current actors for later replies. */
  observe(record: RunObservation, id: string) {
    const { nativeStarted, projectRequest, supplier } = record;
    for (const milestone of record.plan?.milestones ?? [])
      this.owners.set(milestone.id, milestone.owner);
    if (supplier) this.suppliers.set(supplier.milestone, supplier);
    const previous = this.worker;
    if (nativeStarted && actorRole(nativeStarted) === 'steward')
      this.worker = { id, actor: nativeStarted };
    if (nativeStarted && actorRole(nativeStarted) === 'reviewer') this.worker = undefined;
    if (projectRequest?.scope && previous && projectRequest.kind === 'supplier')
      this.requests.set(projectRequest.scope, previous);
    return (
      this.reply(record, previous) ??
      handoff(record, this.owners) ??
      actorHandoff(record, id, previous)
    );
  }

  /** A later decision for the same destination bounds the previous route. */
  register(route: RecordedHandoff) {
    if (!route.slot) return route;
    const previous = this.open.get(route.slot);
    if (previous) previous.until = route.id;
    this.open.set(route.slot, route);
    return route;
  }

  /** Connect recorded answers to their caller and preserve their reply text. */
  private reply({ projectReply, activation }: RunObservation, worker?: Worker): Route | undefined {
    if (projectReply) {
      const caller = this.requests.get(projectReply.scope);
      const component = caller?.actor.component ?? 'architecture';
      return answerRoute(projectReply.owner, component, projectReply.answer);
    }
    const supplier = activation && this.suppliers.get(activation.milestone);
    const outcome = activation?.outcome;
    if (!supplier || outcome?.kind !== 'completed' || !outcome.answer) return;
    const { requester, owner } = supplier.request;
    return {
      ...answerRoute(owner, this.owners.get(requester) ?? requester, outcome.answer),
      milestones: [requester],
      activityIDs: worker?.actor.component === owner ? [worker.id] : undefined,
    };
  }
}

function answerRoute(owner: string, requester: string, answer: string): Route {
  return {
    title: actorName(owner) + ' → ' + actorName(requester),
    role: 'steward',
    components: [requester],
    reason: answer,
    slot: JSON.stringify(['reply', owner, requester]),
  };
}

function actorHandoff(record: RunObservation, id: string, worker?: Worker): Route | undefined {
  const { nativeStarted, projectRequest } = record;
  if (!worker) return;
  if (nativeStarted && actorRole(nativeStarted) === 'reviewer') {
    return {
      title: actorName(worker.actor.component) + ' → ' + actorName(nativeStarted.component),
      role: 'reviewer',
      activityIDs: [worker.id, id],
      reason: 'Independent review started.',
    };
  }
  if (projectRequest?.kind === 'supplier' && projectRequest.owner)
    return {
      title: actorName(worker.actor.component) + ' → ' + actorName(projectRequest.owner),
      role: 'steward',
      activityIDs: [worker.id],
      includesChildRuns: true,
      components: [projectRequest.owner],
      reason: projectRequest.question ?? projectRequest.reason,
      slot: JSON.stringify(['request', projectRequest.owner]),
    };
}

function handoff(
  record: ReturnType<typeof observation>,
  owners: ReadonlyMap<string, string>,
): Route | undefined {
  if (record.supplier) return supplierRoute(record.supplier, owners);
  if (record.repair) {
    const { milestone, activity, reason } = record.repair;
    return {
      title: displayName(owners.get(milestone) ?? milestone) + ' → ' + displayName(activity),
      role: 'steward',
      milestones: [milestone],
      reason,
      slot: JSON.stringify(['repair', milestone]),
    };
  }
  if (record.feedback?.kind === 'rejection')
    return {
      title: 'Reviewer → Director',
      role: 'reviewer',
      slot: 'rejection',
      components: record.feedback.findings.map(({ owner }) => owner),
      reason: record.feedback.findings.map(({ reason }) => reason).join('\n\n'),
    };
  if (record.architectureDelivery) return architectureDelivery;
  return planRoute(record.plan);
}

const architectureDelivery: Route = {
  title: 'Architect → Director',
  role: 'director',
  includesChildRuns: true,
  slot: 'delivery',
  reason: 'Approved architecture delivery requested.',
};

function planRoute(plan: ReturnType<typeof observation>['plan']): Route | undefined {
  const milestones = plan?.milestones ?? [];
  if (!milestones.length) return;
  const roster = [...new Set(milestones.map(({ owner }) => owner))];
  return {
    title: 'Director → ' + roster.map(displayName).join(', '),
    role: 'director',
    slot: 'assignment',
    milestones: milestones.map(({ id }) => id),
    components: roster,
    reason: milestones
      .map(({ id, owner }) => displayName(owner) + ' · ' + displayName(id))
      .join('\n'),
  };
}

function supplierRoute(
  { milestone, request }: NonNullable<ReturnType<typeof observation>['supplier']>,
  owners: ReadonlyMap<string, string>,
): Route {
  const requester = owners.get(request.requester) ?? request.requester;
  return {
    title: displayName(requester) + ' → ' + displayName(request.owner),
    role: 'director',
    slot: JSON.stringify(['supplier', milestone]),
    milestones: [milestone, request.requester],
    components: [request.owner, requester],
    reason: request.question ?? request.reason,
  };
}

function actorName(component: string) {
  return component === 'architecture' ? 'Architect' : displayName(component);
}
