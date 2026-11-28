import { dataOperation, type DataScope } from '../../data/src/index.js';
import type { WorkflowRequests } from '../../coordination/src/index.js';
import {
  architectureResumeInput,
  architectureResumeSelection,
  architectureResumeStatus,
  type ArchitectureResumeStatus,
  workflowReceipt,
} from './browser.js';

type Caller = {
  remote: string;
  principal: string;
  stagingHead?: (baseline: string) => Promise<string | undefined>;
};
type ResolveCaller = (scope: DataScope) => Promise<Caller>;
type Checkpoint = (
  scope: DataScope,
  binding: Caller,
  execution: string,
) => ReturnType<typeof resumeCheckpoint>;

const busy =
  'A workflow is already active for this project. Wait for it to finish, then try Resume again.';

/** Provide operator-facing recovery refusals without leaking internal gateway errors. */
export class ArchitectureResumeUnavailable extends Error {}

/** Register both recovery operations against the same verified receipt and checkpoint. */
export function architectureResumeOperations(
  requests: WorkflowRequests,
  caller: ResolveCaller,
  allowed: (scope: DataScope) => Promise<boolean>,
) {
  const checkpoint = async (scope: DataScope, binding: Caller, execution: string) =>
    resumeCheckpoint(requests, binding, execution, await allowed(scope));
  return {
    'resume-status': dataOperation(
      architectureResumeSelection,
      architectureResumeStatus,
      async (scope, { execution }): Promise<ArchitectureResumeStatus> => {
        const result = await checkpoint(scope, await caller(scope), execution);
        return 'reason' in result
          ? { available: false, reason: result.reason }
          : { available: true };
      },
    ),
    resume: resumeOperation(requests, caller, checkpoint),
  };
}

function resumeOperation(
  requests: WorkflowRequests,
  caller: ResolveCaller,
  checkpoint: Checkpoint,
) {
  return dataOperation(
    architectureResumeInput,
    workflowReceipt,
    async (scope, { execution, id }) => {
      const binding = await caller(scope);
      const prior = await requests.architectureRetry(binding, execution, id);
      if (prior) return workflowReceipt.parse(prior);
      const result = await checkpoint(scope, binding, execution);
      if ('reason' in result) throw new ArchitectureResumeUnavailable(result.reason);
      const retry = await requests.queueArchitectureRetry(
        binding,
        id,
        result.receipt.id,
        result.continuation,
      );
      if (!retry) throw new ArchitectureResumeUnavailable(busy);
      return workflowReceipt.parse(retry);
    },
  );
}

async function resumeCheckpoint(
  requests: WorkflowRequests,
  binding: Caller,
  execution: string,
  allowed: boolean,
) {
  const checkpoint = await requests.architectureCheckpoint(binding, execution);
  if (!checkpoint)
    return {
      reason:
        'This run has no failed delivery with a retained approval. Start a new Architect run if more work is needed.',
    };
  if (!allowed) return { reason: 'Connect an admitted capacity provider to resume delivery.' };
  const current = await requests.current(binding);
  if (current && current.state !== 'finished') return { reason: busy };
  const staging = await binding
    .stagingHead?.(checkpoint.continuation.baseline)
    .catch(() => undefined);
  if (!staging)
    return { reason: 'Staging could not be verified. Restore repository access and try again.' };
  if (staging !== checkpoint.continuation.baseline)
    return {
      reason:
        'Staging has changed since approval. Start a new Architect run to review the changes against current staging.',
    };
  return checkpoint;
}
