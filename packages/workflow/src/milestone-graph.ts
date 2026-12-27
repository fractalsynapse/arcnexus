import { isDeepStrictEqual } from 'node:util';
import { textDigest } from '../../foundation/src/index.js';
import type { Capture } from '../../architecture/src/index.js';
import type { Milestone, Plan, RevisionFeedback } from '../../direction/src/index.js';
import type { TaskEvent, TaskSession } from './services.js';

type Cause = RevisionFeedback | { kind: 'initial' | 'architecture' | 'planner' };
export interface GraphRevision {
  readonly version: number;
  readonly identity: string;
  readonly previous?: string;
  readonly authority: string;
  readonly original: readonly string[];
  readonly added: readonly string[];
  readonly affected: readonly string[];
  readonly cause: Cause;
}

type AcceptedPlan = Extract<TaskEvent, { plan: Plan }>;

function changedNodes(prior: Plan | undefined, next: Plan) {
  const previous = new Map(prior?.milestones.map((node) => [node.id, node]));
  const added: string[] = [],
    affected: string[] = [];
  for (const node of next.milestones) {
    const before = previous.get(node.id);
    if (!before) added.push(node.id);
    if (!isDeepStrictEqual(before, node)) affected.push(node.id);
  }
  return { added, affected };
}

function graphIdentity(revision: Omit<GraphRevision, 'identity'>, plan: Plan) {
  // PostgreSQL JSONB and the file journal can materialize different property orders.
  return textDigest(
    JSON.stringify({ revision, plan }, (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]]),
          )
        : value,
    ),
  );
}

/** Check the chain before resuming any pending effect, including publication. */
export function validateGraphHistory(history: readonly TaskEvent[]) {
  let prior: GraphRevision | undefined;
  for (const event of history) {
    if (!('plan' in event)) continue;
    if (!event.graph) {
      if (prior) throw Error('Missing graph revision');
      continue;
    }
    const { identity, ...revision } = event.graph;
    if (
      revision.previous !== prior?.identity ||
      revision.version !== (prior?.version ?? 0) + 1 ||
      graphIdentity(revision, event.plan) !== identity
    )
      throw Error('Inconsistent retained execution graph');
    prior = event.graph;
  }
}

/** Record attribution in the same fenced event as the exact accepted plan. */
export function graphRevision(session: TaskSession, plan: Plan, reason?: Cause): GraphRevision {
  const history = session.history?.() ?? [];
  const previous = history.findLast((event): event is AcceptedPlan => 'plan' in event);
  const original =
    previous?.graph?.original ??
    (history.find((event): event is AcceptedPlan => 'plan' in event)?.plan ?? plan).milestones.map(
      (node) => node.id,
    );
  const revision = {
    version: (previous?.graph?.version ?? 0) + 1,
    previous: previous?.graph?.identity,
    authority: session.capture.source.revision,
    original,
    ...changedNodes(previous?.plan, plan),
    cause: reason ?? { kind: previous ? ('planner' as const) : ('initial' as const) },
  };
  return { ...revision, identity: graphIdentity(revision, plan) };
}

function checkedState(
  nodes: readonly Milestone[],
  accepted: readonly string[],
  active: readonly string[],
) {
  const index = new Map(nodes.map((node) => [node.id, node]));
  const done = new Set(accepted);
  const engaged = new Set([...accepted, ...active]);
  if (engaged.size !== accepted.length + active.length || index.size !== nodes.length)
    throw Error('Inconsistent milestone state');
  for (const id of engaged) {
    const node = index.get(id);
    if (!node) throw Error('Unknown milestone ' + id);
    if (node.dependsOn?.some((parent) => !done.has(parent)))
      throw Error('Missing accepted predecessor for ' + id);
  }
  return { done, engaged, index };
}

/** Choose a maximal stable batch. Provider capacity and agent slots are separate constraints. */
export function readyMilestones(
  capture: Capture,
  nodes: readonly Milestone[],
  accepted: readonly string[],
  active: readonly string[],
) {
  const { done, engaged, index } = checkedState(nodes, accepted, active);
  const occupied = new Set<string>();
  function reserve({ owner }: Milestone) {
    if (!Object.hasOwn(capture.components, owner)) throw Error('Unknown milestone owner ' + owner);
    const resources = capture.components[owner]!.dependencies?.exclusive ?? [];
    if (resources.some((resource) => occupied.has(resource))) return false;
    for (const resource of resources) occupied.add(resource);
    return true;
  }
  for (const id of active)
    if (!reserve(index.get(id)!)) throw Error('Conflicting active milestone resources: ' + id);
  return nodes.filter(
    (node) =>
      !engaged.has(node.id) && !node.dependsOn?.some((id) => !done.has(id)) && reserve(node),
  );
}

/** Check node identities before using the sequential worker's derived cursor. */
export function acceptedPosition(
  events: readonly TaskEvent[],
  completed: number,
  accepted?: readonly string[],
) {
  if (!accepted) return completed;
  const plan = events.findLast((event): event is AcceptedPlan => 'plan' in event)?.plan;
  if (
    !plan ||
    accepted.length !== completed ||
    accepted.some((id, index) => plan.milestones[index]?.id !== id)
  )
    throw Error('Accepted milestone identity differs from retained graph');
  checkedState(plan.milestones, accepted, []);
  return accepted.length;
}
