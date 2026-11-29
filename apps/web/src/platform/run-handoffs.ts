import type { RunHandoff } from '../../../../packages/ui/src/index.js';
import type { TimelineFrame } from './timeline-stream.js';
import { observation, observationPosition, type ObservationPosition } from './run-observation.js';
import { displayName } from './display-name.js';

export type RecordedHandoff = RunHandoff &
  ObservationPosition & {
    includesChildRuns?: boolean;
    milestones?: readonly string[];
    components?: readonly string[];
    reason?: string;
  };

/** Read handoffs from journaled decisions and accepted plans, including local repairs. */
export function runHandoffs(frames: readonly TimelineFrame[]) {
  const ownerScopes = new Map<string, Map<string, string>>();
  const handoffs: RecordedHandoff[] = [];
  for (const frame of frames) {
    const record = observation(frame);
    const position = observationPosition(frame);
    const task = position.taskID ?? position.scope;
    const owners = ownerScopes.get(task) ?? new Map<string, string>();
    if (record.plan) ownerScopes.set(task, owners);
    for (const milestone of record.plan?.milestones ?? [])
      owners.set(milestone.id, milestone.owner);
    const route = handoff(record, owners);
    if (route) handoffs.push({ ...route, ...position });
  }
  return handoffs;
}

type Route = Omit<RecordedHandoff, keyof ObservationPosition>;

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
    };
  }
  if (record.feedback?.kind === 'rejection')
    return {
      title: 'Reviewer → Director',
      role: 'reviewer',
      components: record.feedback.findings.map(({ owner }) => owner),
      reason: record.feedback.findings.map(({ reason }) => reason).join('\n\n'),
    };
  if (record.architectureDelivery)
    return {
      title: 'Architect → Director',
      role: 'director',
      includesChildRuns: true,
      reason: 'Approved architecture delivery requested.',
    };
  return planRoute(record.plan);
}

function planRoute(plan: ReturnType<typeof observation>['plan']): Route | undefined {
  const milestones = plan?.milestones ?? [];
  if (!milestones.length) return;
  const roster = [...new Set(milestones.map(({ owner }) => owner))];
  return {
    title: 'Director → ' + roster.map(displayName).join(', '),
    role: 'director',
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
    milestones: [milestone, request.requester],
    components: [request.owner, requester],
    reason: request.question ?? request.reason,
  };
}
