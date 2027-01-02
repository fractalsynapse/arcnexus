import type { Milestone, Plan } from './index.js';

/** Preserve completed work and original acceptance while admitting a Director revision. */
export function validateRevision(
  before: Plan,
  after: Plan,
  completed: number,
  positions: ReadonlyMap<string, number>,
) {
  const unchanged = (left: unknown, right: unknown) =>
    JSON.stringify(left) === JSON.stringify(right);
  if (!unchanged(before.focus, after.focus))
    throw new Error('A revised plan must preserve the accepted Focus');
  if (!unchanged(before.milestones.slice(0, completed), after.milestones.slice(0, completed)))
    throw new Error('A revised plan must preserve completed milestones');
  for (const milestone of before.milestones) {
    const current = after.milestones.find(({ id }) => id === milestone.id);
    validateRetainedScope(milestone, current);
    if (!current || !preservesIdentity(milestone, current, unchanged))
      throw new Error(`A revised plan must preserve owner and acceptance for ${milestone.id}`);
    if (
      milestone.intent !== undefined &&
      (current.intent === undefined ||
        milestone.dependsOn?.some((id) => !current.dependsOn?.includes(id)))
    )
      throw new Error(`A revised plan must preserve accepted dependencies for ${milestone.id}`);
    const position = positions.get(milestone.id) ?? 0;
    if (!unchanged(milestone.steps.slice(0, position), current.steps.slice(0, position)))
      throw new Error(`A revised plan must preserve completed Steps for ${milestone.id}`);
  }
}

function preservesIdentity(
  milestone: Milestone,
  current: Milestone | undefined,
  unchanged: (left: unknown, right: unknown) => boolean,
) {
  return (
    current?.owner === milestone.owner &&
    current?.sequence === milestone.sequence &&
    unchanged(current.criteria, milestone.criteria)
  );
}

function validateRetainedScope(milestone: Milestone, current: Milestone | undefined) {
  if (
    JSON.stringify(current?.catalogPaths) !== JSON.stringify(milestone.catalogPaths) ||
    current?.contract !== milestone.contract ||
    current?.checkpointFrom !== milestone.checkpointFrom
  )
    throw new Error('A revision must retain the contract and checkpoint for ' + milestone.id);
  if (JSON.stringify(current?.behavior) !== JSON.stringify(milestone.behavior))
    throw new Error('A revision must retain the accepted behavior for ' + milestone.id);
  if (current?.contribution !== milestone.contribution)
    throw new Error('A revision must retain the captured contribution for ' + milestone.id);
}
