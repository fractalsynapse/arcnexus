import type { Journal } from '../../../../packages/coordination/src/index.js';

export const repair = {
  requester: 'producer',
  owner: 'schema',
  milestone: 'supplied',
  criterion: 'schema-ready',
  diagnostic: 'Duplicate catalog',
};
export function recordRevision(journal: Journal) {
  const { requester, diagnostic, ...scope } = repair;
  const outcome = { kind: 'supplier', ...scope, reason: 'Investigate', evidence: [] };
  journal.record({
    activation: { milestone: requester, owner: 'producer', step: 'testing', outcome },
  });
  journal.record({
    feedback: { kind: 'plan-repair', original: { ...outcome, requester }, diagnostic },
  });
  return {
    kind: 'blocked' as const,
    reason: 'Director repeated an unchanged validation finding: ' + diagnostic,
  };
}

export const verification = {
  id: 'f'.repeat(64),
  revision: 'e'.repeat(40),
  diagnostic: 'Approved verification changes retained evidence for service/testing',
};
export function recordVerification(journal: Journal, head: string, activated: boolean) {
  const { id, diagnostic } = verification;
  journal.record({
    architectureAdoption: { id, revision: verification.revision, receipt: 'approved' },
  });
  if (activated) journal.record({ nativeStarted: { component: 'service' } });
  journal.record({ architecturePending: { id, head, diagnostic } });
  return { kind: 'blocked' as const, reason: diagnostic };
}

export const expiry = { node: 'unseen', deadline: 1800001 };
export type Hold =
  | 'expired'
  | 'cancelled'
  | 'verification'
  | 'activated'
  | boolean
  | 'model'
  | 'failed'
  | 'revision';
export function recordHold(journal: Journal, blocked: Hold, head: string, revision: string) {
  if (blocked === 'cancelled')
    return { kind: 'cancelled' as const, reason: 'Cancelled by operator' };
  if (blocked === 'verification' || blocked === 'activated')
    return recordVerification(journal, head, blocked === 'activated');
  if (blocked === 'revision') return recordRevision(journal);
  if (blocked === 'expired') {
    journal.record({ baseRevision: revision });
    journal.record({ milestoneTiming: { ...expiry, phase: 'expired', at: expiry.deadline } });
    return { kind: 'failed' as const, reason: 'Milestone hard deadline reached: ' + expiry.node };
  }
  if (blocked === 'failed') {
    journal.record({ baseRevision: revision });
    return { kind: 'failed' as const, reason: 'Invalid draft' };
  }
  return blocked ? recordSupplier(journal, blocked === 'model') : { kind: 'blocked' as const };
}

export const supplier = {
  milestone: 'migration',
  owner: 'store',
  step: 'testing',
  reason: 'Unavailable verification runtime',
};

function recordSupplier(journal: Journal, model: boolean) {
  const { milestone, owner, step, reason } = supplier;
  const requester = 'producer';
  const outcome = { kind: 'blocked' as const, reason, evidence: [] };
  const request = { kind: 'supplier', requester, owner, milestone };
  journal.record({
    supplier: { milestone, request },
    plan: { milestones: [{ id: milestone, owner, checkpointFrom: requester }] },
  });
  if (model) journal.record({ nativeStarted: { component: owner, activity: step } });
  journal.record({ activation: { milestone, owner, step, outcome } });
  return outcome;
}

export type EditCase = 'unchanged' | 'missing' | 'foreign' | 'changed';
export const change = { node: 'local', branch: '2-milestone-local', head: 'd'.repeat(40) };
export function localEdit(journal: Journal, parent: string, mode: EditCase) {
  const scope = { contributionNode: change.node, contributionBranch: change.branch };
  const before = 'a'.repeat(64),
    after = 'b'.repeat(64),
    path = 'docs/report.md';
  const initial = { path, before, after };
  journal.record({ ...scope, editIntent: [initial] });
  journal.record({ ...scope, edits: [initial] });
  journal.record({
    ...scope,
    contributionCheckpoint: { parent, head: change.head },
    editReceipt: { ...initial, id: 'c'.repeat(64) },
  });
  const edit = { path, before: after, after: mode === 'changed' ? before : after };
  journal.record({ ...scope, editIntent: [edit] });
  journal.record({ ...scope, edits: [edit] });
  if (mode !== 'missing')
    journal.record({
      ...scope,
      contributionBranch: mode === 'foreign' ? 'other' : change.branch,
      editReceipt: { ...edit, id: 'd'.repeat(64) },
    });
}
