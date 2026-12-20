import { createElement as h, type ReactNode } from 'react';
import { RunEvidence, type EvidenceItem } from './run-evidence.js';

/** Compose the disposition, references, and verification for any agent's run. */
export function RunOutcome({
  status,
  references,
  evidence,
  children,
}: {
  status: { label: string; state: EvidenceItem['state'] };
  references?: ReactNode;
  evidence: readonly EvidenceItem[];
  children?: ReactNode;
}) {
  return h(
    'div',
    { className: 'arc-run-outcome' },
    h(
      'strong',
      { className: 'arc-outcome-state', 'data-evidence-state': status.state },
      status.label,
    ),
    references,
    h(RunEvidence, { items: evidence }),
    children,
  );
}
