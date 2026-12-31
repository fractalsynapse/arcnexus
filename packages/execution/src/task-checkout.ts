import { active } from './contribution-context.js';

/** Scope every async continuation to the correct task as well as its milestone. */
export function currentContribution(task: TaskCheckout) {
  const workspace = active.getStore();
  return workspace?.task === task ? workspace : undefined;
}

/** Shared task checkout access for central and milestone-scoped worktrees. */
export abstract class TaskCheckout {
  private workspace?: string;
  private integrationBranch?: string;

  /** Resolve this continuation’s assigned checkout. */
  get worktree() {
    return currentContribution(this)?.path ?? this.workspace;
  }

  /** Replace only the central task directory. */
  set worktree(path: string | undefined) {
    if (currentContribution(this)) throw Error('Cannot replace a contribution worktree');
    this.workspace = path;
  }

  /** Bind Git effects to the active contribution or the task itself. */
  get branch() {
    return currentContribution(this)?.branch ?? this.integrationBranch;
  }

  /** Set the task ref outside milestone execution. */
  set branch(branch: string | undefined) {
    if (currentContribution(this)) throw Error('Cannot replace a contribution branch');
    this.integrationBranch = branch;
  }
}
