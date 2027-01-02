/** Keep departed-worker reconciliation ahead of new work; order eligible work durably. */
export function compareWorkflowOffers(
  left: { state?: string; priority?: string; ordinal?: string },
  right: { state?: string; priority?: string; ordinal?: string },
) {
  const recovery = Number(right.state === 'running') - Number(left.state === 'running');
  if (recovery) return recovery;
  const priority = Number(right.priority === 'focused') - Number(left.priority === 'focused');
  if (priority) return priority;
  if (left.ordinal === undefined || right.ordinal === undefined || left.ordinal === right.ordinal)
    return 0;
  return BigInt(left.ordinal) < BigInt(right.ordinal) ? -1 : 1;
}
