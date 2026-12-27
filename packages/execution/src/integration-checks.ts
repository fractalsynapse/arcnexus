import type { Milestone } from '../../direction/src/index.js';
import type { HostTask } from './index.js';
import { checkMatches } from './check.js';
import { git } from './git.js';
import { runCheck } from './run-check.js';
import { activityVerificationIDs } from './steward-check.js';
import { withOverlay } from './sequence-replay.js';

/** Reapply the exact owner requirements on a prospective task tree changed by a sibling. */
export async function recheckIntegration(
  task: HostTask,
  node: Milestone,
  commit: string,
  signal: AbortSignal,
) {
  const owner = node.owner;
  const gate = task.capture.components[owner]!.activityFlow.verification;
  if (!gate) throw Error('Missing contribution verification for ' + owner);
  const scope = { owner, activity: gate.after, expected: 'pass' as const, milestone: node.id };
  const tree = git(task.worktree!, 'rev-parse', commit + '^{tree}');
  return withOverlay(task, commit, tree, async (context) => {
    for (const command of activityVerificationIDs(task.capture, scope)) {
      const result = await task.measure('verification', () =>
        runCheck(task, command, signal, scope, context),
      );
      if (!checkMatches(result))
        throw Error('Contribution integration check failed: ' + command + ' ' + result.log);
    }
  });
}
