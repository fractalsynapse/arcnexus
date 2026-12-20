import {
  executionNotice,
  executionResource,
  type ExecutionPhase,
} from '../../../../packages/coordination/src/execution-resources.js';
import type { VerificationProgress } from '../../../../packages/coordination/src/execution-verification.js';
import type { CommandState } from '../../../../packages/ui/src/index.js';
import { agentRoutes } from '../plugins/workspace-plugin.js';
import type { RunReviewAdapter } from './run-review.js';

export type EvidenceStep = readonly [keyof VerificationProgress, string];

export interface AgentRunSource {
  path: string;
  label: { title: string; actor: string; events: string };
  collection(projectRoot: string, location: string): string;
  command(state: CommandState, location: string): boolean;
  notice: string;
  inspection?: string;
  exactReceipt?: boolean;
  followActiveActivities?: boolean;
  evidence: readonly EvidenceStep[];
  review?: RunReviewAdapter;
}

const deliveryEvidence = [
  ['review', 'Independent review'],
  ['staging', 'Staging verification'],
] as const satisfies readonly EvidenceStep[];

/** Bind a phase to the existing gateway without coupling the workspace to its resource names. */
export function phaseRun(
  phase: ExecutionPhase,
  {
    steps,
    label,
    ...options
  }: Pick<AgentRunSource, 'inspection' | 'review' | 'exactReceipt'> & {
    label: Omit<AgentRunSource['label'], 'title'>;
    steps: readonly EvidenceStep[];
  },
): AgentRunSource {
  const route = agentRoutes[phase];
  return {
    ...options,
    path: route.path,
    label: { ...label, title: route.label },
    collection: (root) => root + '/' + executionResource(phase),
    notice: executionNotice(phase),
    command: (state) => state.operation === route.defaultOperation,
    evidence: [...steps, ...deliveryEvidence],
  };
}
