type Frame = { run?: number; taskID?: string; observation: unknown };
type Boundary = {
  architectureDelivery?: string;
  taskExecution?: unknown;
  outcome?: { kind?: unknown };
};

/** Follow display boundaries without changing the retained journal or its cursors. */
export class AttemptWindow {
  private attempt?: number;
  private completed = false;
  private deliveringArchitecture = false;
  private receiptScoped = false;

  /** Return true when a root run follows a completed attempt. */
  advance({ run, taskID, observation }: Frame, execution: string | undefined) {
    if (!execution || taskID !== execution || run === undefined) return false;
    const reset = this.completed && this.attempt !== run;
    this.attempt = run;
    this.completed = (!reset && this.completed) || this.completedOutcome(observation as Boundary);
    return reset;
  }

  /** Wait for a known fresh run before showing its observations. */
  includes(expected?: string) {
    return !expected || (this.attempt !== undefined && this.attempt >= Number(expected));
  }

  /** Preserve the reviewed batch when its authorized delivery has unfinished work. */
  private completedOutcome(observation: Boundary | null) {
    if (observation?.taskExecution) this.receiptScoped = true;
    if (this.receiptScoped) return false;
    if (observation?.architectureDelivery) this.deliveringArchitecture = true;
    const kind = observation?.outcome?.kind;
    if (typeof kind !== 'string' || kind === 'blocked') return false;
    if (kind === 'failed' && this.deliveringArchitecture) return false;
    this.deliveringArchitecture = false;
    return true;
  }
}
