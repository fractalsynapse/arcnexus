/** Preserve the confirmed Git result and the check policy that authorized its observation. */
export interface StagingLanding {
  target: string;
  commit: string;
  parent: string;
  tree: string;
  issue: string;
  review: string;
  policy: string;
}

export interface StagingCorrectionBasis {
  failure: string;
  landing: string;
  base: string;
}

export interface StagingAttempt extends Pick<StagingLanding, 'target' | 'parent' | 'issue'> {
  correction?: StagingCorrectionBasis;
}

export interface StagingBarrier extends StagingLanding {
  receipt: string;
  task: string;
  failure?: string | null;
}

export interface StagingIntegration {
  readonly pending: boolean;
  begin(): Promise<void>;
  resolved(): Promise<void>;
  releaseUnclaimed?(): Promise<boolean>;
  barrier(target: string): Promise<StagingBarrier | undefined>;
  authorize(attempt: StagingAttempt): Promise<void>;
  confirmed(landing: StagingLanding & Pick<StagingAttempt, 'correction'>): Promise<void>;
  failed(landing: StagingLanding, failure: string): Promise<void>;
  verified(landing: StagingLanding): Promise<void>;
}

/** Retain a named hold when staging authority cannot safely be acquired. */
export class StagingIntegrationUnavailable extends Error {}
