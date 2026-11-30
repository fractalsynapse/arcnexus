import { createElement as h, type PropsWithChildren } from 'react';
import { MarkdownView, RunOutcome, type EvidenceItem } from '../../../../packages/ui/src/index.js';
import type { VerificationProgress } from '../../../../packages/coordination/src/execution-verification.js';
import type { ModelResponseReference } from '../../../../packages/coordination/src/execution-resources.js';
import type { TaskOutcome } from '../../../../packages/workflow/src/services.js';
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

const outcomes = {
  blocked: { label: 'Waiting', state: 'pending' },
  cancelled: { label: 'Cancelled', state: 'pending' },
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
  const { phase } = useExecution();
  const { active, outcome, verificationProgress } = value;
  return h(
    RunOutcome,
    {
      status: outcomeStatus(active, outcome?.kind, planned, verificationProgress),
      references: h(OutcomeLinks, { value, remote }),
      evidence: evidenceItems(phase, verificationProgress, outcome?.kind),
    },
    outcome?.reason && h(MarkdownView, { content: outcome.reason, message: true }),
    h(AgentOutcomes, { responses: value.agentResponses }),
    children,
  );
}

function outcomeStatus(
  active: boolean | undefined,
  kind: TaskOutcome['kind'] | undefined,
  planned: string,
  progress?: VerificationProgress,
): { label: string; state: EvidenceItem['state'] } {
  if (kind === 'blocked' && progress?.staging?.state === 'failed')
    return { label: 'Staging verification failed', state: 'failed' };
  if (active && kind !== 'blocked') return { label: 'In progress', state: 'active' };
  if (kind === 'planned') return { label: planned, state: 'pending' };
  return (kind && outcomes[kind]) || { label: 'Recorded', state: 'pending' };
}

function evidenceItems(
  phase: string,
  progress?: VerificationProgress,
  kind?: TaskOutcome['kind'],
): EvidenceItem[] {
  const steps: readonly (readonly [keyof VerificationProgress, string])[] = [
    ['approval', phase === 'architect' ? 'Architecture batch' : 'Objective review'],
    phase === 'architect' ? ['ownership', 'Ownership check'] : ['checks', 'Candidate checks'],
    ['review', 'Independent review'],
    ['staging', 'Staging verification'],
  ];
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
