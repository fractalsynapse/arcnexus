import { createElement as h, type PropsWithChildren } from 'react';
import { MarkdownView, RunOutcome, type EvidenceItem } from '../../../../packages/ui/src/index.js';
import type { VerificationProgress } from '../../../../packages/coordination/src/execution-verification.js';
import type { ModelResponseReference } from '../../../../packages/coordination/src/execution-resources.js';
import type { TaskOutcome } from '../../../../packages/workflow/src/services.js';
import type { EvidenceStep } from './agent-run-source.js';
import { useExecution } from './execution-scope.js';
import { OutcomeLinks } from './outcome-links.js';
import { AgentOutcomes } from './agent-outcomes.js';

export interface RecordedOutcome {
  active?: boolean;
  issue?: string;
  pull?: { url: string; state?: string } | null;
  changedPaths?: readonly string[];
  verificationProgress?: VerificationProgress;
  agentResponses?: readonly ModelResponseReference[];
  outcome?: {
    kind?: TaskOutcome['kind'];
    summary?: string;
    reason?: string;
    commit?: string;
  } | null;
}

export function deliveredRevision(value?: RecordedOutcome) {
  return value?.outcome?.kind === 'merged' ? value.outcome.commit : undefined;
}

const outcomes = {
  blocked: { label: 'Blocked', state: 'pending' },
  cancelled: { label: 'Cancelled', state: 'pending' },
  yielded: { label: 'Yielded for focused work', state: 'pending' },
  failed: { label: 'Execution failed', state: 'failed' },
  invalid: { label: 'Unable to run', state: 'failed' },
  merged: { label: 'Verified on staging', state: 'passed' },
  satisfied: { label: 'Requirements already satisfied', state: 'passed' },
} satisfies Partial<Record<TaskOutcome['kind'], { label: string; state: EvidenceItem['state'] }>>;

/** Give the configured agent outcome the same evidence and delivery presentation as its peers. */
export function ExecutionOutcome({
  value,
  remote,
  planned,
  children,
}: PropsWithChildren<{
  value: RecordedOutcome;
  remote?: string;
  planned: string;
}>) {
  const { source, active, execution, receipt } = useExecution();
  const { outcome, verificationProgress } = value;
  const exact = receipt?.execution === execution ? receipt : undefined;
  const running = exact ? active : value.active;
  const kind = exact?.state === 'queued' || exact?.state === 'running' ? undefined : outcome?.kind;
  return h(
    RunOutcome,
    {
      status: outcomeStatus(running, kind, planned, verificationProgress),
      references: h(OutcomeLinks, { value, remote }),
      evidence: evidenceItems(source.evidence, verificationProgress, kind),
    },
    h(ReceiptStatus),
    kind && outcome?.reason && h(MarkdownView, { content: outcome.reason, message: true }),
    h(AgentOutcomes, { responses: value.agentResponses }),
    children,
  );
}

function ReceiptStatus() {
  const { receipt } = useExecution();
  return receipt?.priority
    ? h(
        'p',
        null,
        receipt.priority === 'focused' ? 'Focused work' : 'Background work',
        receipt.waitReason && ' · Waiting for ' + receipt.waitReason,
      )
    : null;
}

function outcomeStatus(
  active: boolean | undefined,
  kind: TaskOutcome['kind'] | undefined,
  planned: string,
  progress?: VerificationProgress,
): { label: string; state: EvidenceItem['state'] } {
  if (kind === 'blocked' && progress?.staging?.state === 'failed')
    return { label: 'Staging verification failed', state: 'failed' };
  if (active)
    return kind === 'blocked'
      ? { label: 'Waiting', state: 'pending' }
      : { label: 'In progress', state: 'active' };
  if (kind === 'planned') return { label: planned, state: 'pending' };
  return (kind && outcomes[kind]) || { label: 'Recorded', state: 'pending' };
}

function evidenceItems(
  steps: readonly EvidenceStep[],
  progress?: VerificationProgress,
  kind?: TaskOutcome['kind'],
): EvidenceItem[] {
  return steps.map(([key, label]) => ({
    label,
    ...(progress?.[key] ?? historicalStep(key, kind)),
  }));
}

function historicalStep(
  key: keyof VerificationProgress,
  kind?: TaskOutcome['kind'],
): Omit<EvidenceItem, 'label'> {
  if (key === 'staging' && kind === 'merged')
    return { state: 'passed', detail: 'Verified on the staging branch' };
  return { state: 'pending', detail: 'Not recorded' };
}
