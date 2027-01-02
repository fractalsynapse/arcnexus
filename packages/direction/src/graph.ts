import { team } from '../../team/src/index.js';
import type { Capture } from '../../architecture/src/index.js';
import type { Milestone, Plan } from './index.js';

export interface ProfileRequirement {
  milestone: Milestone;
  capability: string;
  provider: string;
  candidates: readonly string[];
}

function selectedSequence(node: Pick<Milestone, 'sequence' | 'contribution'>) {
  return node.sequence ?? node.contribution ?? 'default';
}

/**
 * Resolve every pending milestone's required capability deliveries from the component profiles.
 * A single provider milestone is linked automatically; ambiguous providers must be named.
 */
export function profileRequirements(
  capture: Capture,
  plan: Plan,
  completed = 0,
): ProfileRequirement[] {
  const providers = team.providers(capture.components);
  const requirements: ProfileRequirement[] = [];
  for (const [index, milestone] of plan.milestones.entries()) {
    if (index < completed) continue;
    const profile = capture.components[milestone.owner]?.dependencies;
    for (const { capability, when } of profile?.requires ?? []) {
      if (when && !when.includes(selectedSequence(milestone))) continue;
      const provider = providers.get(capability);
      if (!provider) throw Error('Unknown capability ' + capability);
      if (provider.available) continue;
      const candidates = plan.milestones
        .filter((candidate) => candidate.owner === provider.owner && candidate.id !== milestone.id)
        .map((candidate) => candidate.id);
      requirements.push({ milestone, capability, provider: provider.owner, candidates });
    }
  }
  return requirements;
}

/**
 * Add the profile-derived provider edge for every unambiguous capability requirement.
 * Ambiguous providers remain explicit Director choices so a tight graph never guesses.
 */
export function linkProfileDependencies(capture: Capture, plan: Plan, completed = 0): Plan {
  const requirements = profileRequirements(capture, plan, completed);
  const milestones = [...plan.milestones];
  for (const { milestone, capability, provider, candidates } of requirements) {
    const index = milestones.findIndex(({ id }) => id === milestone.id);
    const current = milestones[index]!;
    const dependencies = new Set(current.dependsOn ?? []);
    if (!candidates.length)
      throw Error(`${current.id} requires a delivery of ${capability} by ${provider}`);
    if (candidates.some((id) => dependencies.has(id))) continue;
    if (candidates.length > 1)
      throw Error(
        `${current.id} requires a delivery of ${capability} by ${provider}; name one of ${candidates.join(', ')} in dependsOn`,
      );
    dependencies.add(candidates[0]!);
    milestones[index] = { ...current, dependsOn: [...dependencies] };
  }
  return { ...plan, milestones };
}

/** Preserve the Director's tie order independently of forward references. */
export function orderMilestones(nodes: readonly Milestone[]) {
  const pending = new Map(nodes.map((node) => [node.id, node]));
  if (pending.size !== nodes.length) throw Error('Duplicate milestone id');
  for (const node of nodes) {
    for (const dependency of node.dependsOn ?? [])
      if (!pending.has(dependency))
        throw Error('Unknown dependency for ' + node.id + ': ' + dependency);
  }
  const ordered: Milestone[] = [];
  while (pending.size) {
    const next = nodes.find(
      (node) => pending.has(node.id) && !node.dependsOn?.some((id) => pending.has(id)),
    );
    if (!next)
      throw Error(
        'Cyclic dependency among remaining milestones: ' + [...pending.keys()].join(', '),
      );
    pending.delete(next.id);
    ordered.push(next);
  }
  return ordered;
}

/** Check declared unmet deliveries. A consumer must identify its accountable provider. */
export function checkDeliveries(capture: Capture, plan: Plan, completed: number) {
  if (plan.milestones.some((m) => m.checkpointFrom)) validateHandoffs(plan.milestones);
  const providers = team.providers(capture.components);
  for (const node of plan.milestones.slice(completed)) {
    validateEffects(plan, node, providers);
  }
  for (const { milestone, capability, provider, candidates } of profileRequirements(
    capture,
    plan,
    completed,
  )) {
    if (!candidates.length)
      throw Error(`${milestone.id} requires a delivery of ${capability} by ${provider}`);
    if (!candidates.some((id) => milestone.dependsOn?.includes(id)))
      throw Error(`${milestone.id} requires a delivery of ${capability} by ${provider}`);
  }
}

/** Retain one witness per downstream node in the validated delivery order. */
export function dependencyPaths(plan: Plan, origin: string) {
  const paths = new Map<string, string[]>([[origin, [origin]]]);
  for (const node of plan.milestones) {
    const parent = node.dependsOn?.find((id) => paths.has(id));
    if (parent) paths.set(node.id, [...paths.get(parent)!, node.id]);
  }
  return paths;
}

/** Show a reverse dependency before edits and again at the corresponding revision. */
export function dependencyReview(plan: Plan | undefined, origin: string, target?: string) {
  const requester = plan?.milestones.find((m) => m.id === origin);
  if (!plan || !requester) return;
  const paths = dependencyPaths(plan, origin);
  const consumers = plan.milestones.flatMap(({ id, owner, intent, criteria }) => {
    const path = paths.get(id);
    if (!path || owner === requester.owner || (target && target !== id)) return [];
    return [{ path, owner, intent, criteria }];
  });
  if (consumers.length)
    return {
      consumers,
      action:
        'These consumers already depend on this milestone. Before editing, trace each affected public call through failure, recovery and persistence at the owning boundary. Use existing capabilities where sufficient. If a consumer must change first, raise the specific missing behavior and evidence immediately. Reversing the whole path creates a cycle. Isolate the smallest independent prerequisite or use a supported joint checkpoint. Keep unrelated work downstream.',
    };
}

function validateEffects(
  plan: Plan,
  node: Milestone,
  providers: ReturnType<typeof team.providers>,
) {
  for (const effect of node.behavior?.effects ?? []) {
    const provider = providers.get(effect.capability);
    if (!provider) throw Error('Unknown capability ' + effect.capability);
    const writer = plan.milestones.find((m) => m.id === effect.writer);
    if (
      !writer ||
      writer.owner !== provider.owner ||
      (writer.id !== node.id && !node.dependsOn?.includes(writer.id))
    )
      throw Error(
        node.id +
          ' needs the accountable writer for ' +
          effect.capability +
          ' from ' +
          provider.owner,
      );
    if (!writer.criteria.some((c) => c.id === effect.criterion))
      throw Error('Unknown writer criterion ' + effect.criterion + ' on ' + writer.id);
  }
}

/** Verify reachability after proposed private deliveries are linked to their requesters. */
function validateHandoffs(nodes: readonly Milestone[]) {
  const done = new Set<string>();
  while (done.size < nodes.length) {
    const next = nodes.find(
      (n) =>
        !done.has(n.id) &&
        !n.dependsOn?.some((id) => !done.has(id)) &&
        privateDeliveriesReady(n, nodes, done),
    );
    if (!next) throw Error('Cyclic private handoff through a paused requester');
    done.add(next.id);
  }
}

/** Only the paused requester may use a private supplier before the requester integrates. */
export function privateDeliveriesReady(
  node: Milestone,
  nodes: readonly Milestone[],
  done: ReadonlySet<string>,
) {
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
