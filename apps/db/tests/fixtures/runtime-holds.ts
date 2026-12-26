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
