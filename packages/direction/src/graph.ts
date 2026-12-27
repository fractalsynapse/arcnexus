import { team } from '../../team/src/index.js';
import type { Capture } from '../../architecture/src/index.js';
import type { Milestone, Plan } from './index.js';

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
  const providers = team.providers(capture.components);
  const owners = new Map(plan.milestones.map((node) => [node.id, node.owner]));
  for (const node of plan.milestones.slice(completed)) {
    const profile = capture.components[node.owner]?.dependencies;
    for (const { capability, when } of profile?.requires ?? []) {
      if (when && !when.includes(node.contribution ?? 'default')) continue;
      const provider = providers.get(capability);
      if (!provider) throw Error('Unknown capability ' + capability);
      if (!provider.available && !node.dependsOn?.some((id) => owners.get(id) === provider.owner))
        throw Error(node.id + ' requires a delivery of ' + capability + ' by ' + provider.owner);
    }
  }
}
