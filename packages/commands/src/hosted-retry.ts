import { workflowRequest } from './request.js';
import { dataOperation, type DataScope } from '../../data/src/index.js';
import type { RecoveryDeployment, WorkflowRequests } from '../../coordination/src/index.js';
import {
  architectureResumeInput,
  architectureResumeSelection,
  architectureResumeStatus,
  workflowReceipt,
  workflowRetry,
} from './browser.js';

type Caller = {
  remote: string;
  principal: string;
  stagingHead?: (baseline: string) => Promise<string | undefined>;
  stagingRecovery?: RecoveryDeployment;
};
type ResolveCaller = (scope: DataScope) => Promise<Caller>;
type OwnedReceipt = Awaited<ReturnType<WorkflowRequests['read']>>;

const noCheckpoint = 'This receipt has no recoverable checkpoint.';
const changed = 'This receipt has changed. Refresh it before trying Retry again.';

/** Report safe recovery refusals through the gateway without exposing internal errors. */
export class WorkflowRetryUnavailable extends Error {}

/** Derive recovery capability and requeue exact retained requests through one command boundary. */
export class HostedRetry {
  /** Couple operator authority with Coordination's durable checkpoint lookup. */
  constructor(
    private readonly requests: WorkflowRequests,
    private readonly caller: ResolveCaller,
    private readonly allowed: (scope: DataScope) => Promise<boolean>,
  ) {}

  /** Keep support for older Architect clients while routing them to the same receipt. */
  operations() {
    return {
      retry: dataOperation(workflowRetry, workflowReceipt, async (scope, { id, version }) => {
        const caller = await this.caller(scope);
        const receipt = await this.requests.read(caller, id);
        return this.retry(scope, caller, receipt, version);
      }),
      'resume-status': dataOperation(
        architectureResumeSelection,
        architectureResumeStatus,
        (scope, { execution }) => this.architectureStatus(scope, execution),
      ),
      resume: dataOperation(
        architectureResumeInput,
        workflowReceipt,
        async (scope, { execution }) => {
          const caller = await this.caller(scope);
          const receipt = await this.architectureReceipt(caller, execution);
          if (!receipt) throw new WorkflowRetryUnavailable(noCheckpoint);
          return this.retry(scope, caller, receipt);
        },
      ),
    };
  }

  /** Project a capability only for the caller and the exact retained receipt they can reopen. */
  async present(scope: DataScope, caller: Caller, receipt: OwnedReceipt) {
    if (receipt.state === 'waiting') {
      const held = await this.requests.retryCheckpoint(caller, receipt);
      if (held?.kind === 'admission')
        return workflowReceipt.parse({
          ...receipt,
          gate: null,
          retryable: await this.allowed(scope),
        });
    }
    if (receipt.state !== 'finished') return workflowReceipt.parse(receipt);
    const checkpoint = await this.checkpoint(scope, caller, receipt);
    return workflowReceipt.parse({ ...receipt, retryable: !('reason' in checkpoint) });
  }

  /** Lock recovery to the observed receipt version and acknowledge overlapping submissions. */
  private async retry(scope: DataScope, caller: Caller, receipt: OwnedReceipt, version?: string) {
    if (!(await this.allowed(scope))) throw new Error('Data operation not authorized');
    if (inProgress(receipt)) return workflowReceipt.parse(receipt);
    if (version !== undefined && version !== receipt.version)
      throw new WorkflowRetryUnavailable(changed);
    const checkpoint = await this.checkpoint(scope, caller, receipt, true);
    if ('reason' in checkpoint) throw new WorkflowRetryUnavailable(checkpoint.reason);
    const queued = await this.requests.queueRetry(caller, checkpoint);
    if (queued) return workflowReceipt.parse(queued);
    const current = await this.requests.read(caller, receipt.id);
    if (inProgress(current)) return workflowReceipt.parse(current);
    throw new WorkflowRetryUnavailable(
      current.version !== receipt.version
        ? changed
        : 'Another workflow is using this project. Wait for it to finish, then retry.',
    );
  }

  /** Verify the same approval baseline before resuming an Architect batch. */
  private async checkpoint(
    scope: DataScope,
    caller: Caller,
    receipt: OwnedReceipt,
    allowed?: boolean,
  ): Promise<
    NonNullable<Awaited<ReturnType<WorkflowRequests['retryCheckpoint']>>> | { reason: string }
  > {
    if (!workflowRequest.safeParse(receipt.request).success)
      return {
        reason: 'This historical request cannot be retried with the current command format.',
      };
    if (!(allowed ?? (await this.allowed(scope))))
      return { reason: 'Connect an admitted capacity provider to retry this run.' };
    const checkpoint = await this.requests.retryCheckpoint(caller, receipt);
    if (!checkpoint) return { reason: noCheckpoint };
    if (checkpoint.kind === 'staging-policy') return this.policyDeployment(caller, checkpoint);
    if (checkpoint.kind !== 'architecture') return checkpoint;
    const baseline = checkpoint.continuation.baseline;
    const head = await caller.stagingHead?.(baseline).catch(() => undefined);
    if (!head)
      return { reason: 'Staging could not be verified. Restore repository access and try again.' };
    if (head !== baseline)
      return {
        reason:
          'Staging has changed since approval. Start a new Architect run to review the changes against current staging.',
      };
    return checkpoint;
  }

  /** Match the authenticated upstream observation to the trusted deployment binding. */
  private async policyDeployment(
    caller: Caller,
    checkpoint: Extract<
      NonNullable<Awaited<ReturnType<WorkflowRequests['retryCheckpoint']>>>,
      { kind: 'staging-policy' }
    >,
  ) {
    const { stagingRecovery: deployment, stagingHead } = caller;
    const baseline = checkpoint.receipt.revision;
    const head = await stagingHead?.(baseline).catch(() => undefined);
    if (head === baseline && !checkpoint.deferred)
      return { kind: 'staging', receipt: checkpoint.receipt } as const;
    if (!deployment)
      return {
        reason: 'An approved Host deployment for staging recovery is unavailable.',
      } as const;
    if (head !== deployment.revision || head === baseline)
      return {
        reason: 'Current staging does not match the approved recovery deployment.',
      } as const;
    return { ...checkpoint, deployment };
  }

  /** Resolve the previous Architect status endpoint through exact workflow recovery. */
  private async architectureStatus(scope: DataScope, execution: string) {
    const caller = await this.caller(scope);
    const receipt = await this.architectureReceipt(caller, execution);
    if (!receipt) return { available: false, reason: noCheckpoint } as const;
    const checkpoint = await this.checkpoint(scope, caller, receipt);
    return 'reason' in checkpoint
      ? ({ available: false, reason: checkpoint.reason } as const)
      : ({ available: true } as const);
  }

  /** Look up only the original Architect execution behind a legacy recovery request. */
  private async architectureReceipt(caller: Caller, execution: string) {
    const receipt = await this.requests.readExecution(caller, execution).catch(() => undefined);
    const parsed = workflowReceipt.safeParse(receipt);
    if (receipt?.execution !== execution || parsed.data?.request.command !== 'architecture_update')
      return;
    return receipt;
  }
}

function inProgress(receipt: OwnedReceipt) {
  return (
    (receipt.state === 'queued' || receipt.state === 'running') &&
    !receipt.gate &&
    !!receipt.execution
  );
}
