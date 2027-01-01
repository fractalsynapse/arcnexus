import type {
  BranchRetirementResult,
  GitPublicationResult,
  RepositoryMergeDispatch,
} from '../../collaboration/src/index.js';

export interface HostedStagingPublisher {
  (
    input: Omit<RepositoryMergeDispatch, 'receipt' | 'worker'>,
    signal: AbortSignal,
  ): Promise<GitPublicationResult>;
  retire?: (branch: string, signal: AbortSignal) => Promise<BranchRetirementResult>;
}
