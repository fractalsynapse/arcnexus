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
      handoffReady(node, nodes, done) &&
      !engaged.has(node.id) &&
      !node.dependsOn?.some((id) => !done.has(id)) &&
      reserve(node),
  );
}

/** Report only the contiguous prefix for consumers of the historical position format. */
export function prefix(nodes: readonly Milestone[], accepted: ReadonlySet<string>) {
  const index = nodes.findIndex((node) => !accepted.has(node.id));
  return index < 0 ? nodes.length : index;
}

/** Preserve accepted work even when another independent node is still open. */
export function preserveAccepted(before: Plan, after: Plan, accepted: ReadonlySet<string>) {
  for (const id of accepted)
    if (
      !isDeepStrictEqual(
        before.milestones.find((node) => node.id === id),
        after.milestones.find((node) => node.id === id),
      )
    )
      throw Error('A revised plan must preserve completed milestone ' + id);
}

/** Reconstruct node identities at the position's own graph version. */
export function acceptedPosition(
  events: readonly TaskEvent[],
  completed: number,
  accepted?: readonly string[],
) {
  const plan = events.findLast((event): event is AcceptedPlan => 'plan' in event)?.plan;
  if (!plan && !accepted) return;
  if (!plan) throw Error('Missing retained milestone graph');
  const ids = accepted ?? plan.milestones.slice(0, completed).map((node) => node.id);
  const done = new Set(ids);
  const closed = new Set(
    events.flatMap((e) =>
      'milestoneClosed' in e && e.milestoneClosed ? [e.milestoneClosed.id] : [],
    ),
  );
  if (
    prefix(plan.milestones, done) !== completed ||
    ids.slice(completed).some((id) => !closed.has(id)) ||
    !isDeepStrictEqual(
      plan.milestones.filter((n) => done.has(n.id)).map((n) => n.id),
      ids,
    )
  )
    throw Error('Accepted milestone identity differs from retained graph');
  checkedState(plan.milestones, ids, []);
  return ids;
}

/**
 * Hold linked work until the requester pauses. Only that requester receives a private
 * delivery. Other nodes need the complete chain to reach the shared task checkout.
 */
export function handoffReady(
  node: Milestone,
  nodes: readonly Milestone[],
  done: ReadonlySet<string>,
) {
  if (
    node.checkpointFrom &&
    !nodes.some((m) => m.id === node.checkpointFrom && m.dependsOn?.includes(node.id))
  )
    return false;
  for (const id of node.dependsOn ?? []) {
    let supplier = nodes.find((m) => m.id === id);
    const seen = new Set<string>();
    while (supplier?.checkpointFrom && supplier.checkpointFrom !== node.id) {
      if (seen.has(supplier.id) || !done.has(supplier.checkpointFrom)) return false;
      seen.add(supplier.id);
      supplier = nodes.find((m) => m.id === supplier!.checkpointFrom);
    }
  }
  return true;
}
