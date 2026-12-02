/** The exact approved checkpoint a hosted Architect retry must find. */
export interface ArchitectureContinuation {
  execution: string;
  baseline: string;
  proposal: string;
  afterRun: number;
  scopeReceipt?: string | null;
  reconcileStaging?: true;
}
