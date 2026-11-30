export interface StagingIntegration {
  readonly pending: boolean;
  begin(): Promise<void>;
  resolved(): Promise<void>;
}

/** Retain a named hold when staging authority cannot safely be acquired. */
export class StagingIntegrationUnavailable extends Error {}
