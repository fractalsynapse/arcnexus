import { affectedConsumers } from './sequence-checks.js';
import { executesStep, type Milestone } from '../../direction/src/index.js';
import type { ContributionWorkspace } from './milestone-workspace.js';
import { active } from './contribution-context.js';
import { checkMatches } from './check.js';
import { git } from './git.js';
import { runCheck } from './run-check.js';
import { withOverlay } from './sequence-replay.js';

/** Reapply the exact owner requirements on a prospective task tree changed by a sibling. */
export async function recheckIntegration(
  space: ContributionWorkspace,
  node: Milestone,
  commit: string,
  signal: AbortSignal,
) {
  const { task } = space;
  const scopes = integrationScopes(space, node);
  const tree = git(task.worktree!, 'rev-parse', commit + '^{tree}');
  return active.run(space, () =>
    withOverlay(task, commit, tree, async (context) => {
      for (const target of scopes) {
        const { owner, activity } = target;
        const { shell } = task.capture.inspectVerification(owner, activity).grants;
        for (const command of shell.verification) {
          const result = await task.measure('verification', () =>
            runCheck(task, command, signal, { ...target, expected: 'pass' }, context),
          );
          if (result.status === 'not-applicable' && shell.checkScopes?.[command]) continue;
          if (!checkMatches(result))
            throw Error('Contribution integration check failed: ' + command + ' ' + result.log);
        }
      }
    }),
  );
}

function integrationScopes(space: ContributionWorkspace, node: Milestone) {
  const { task } = space;
  const owner = node.owner;
  if (space.binding.id !== node.id || space.binding.owner !== owner)
    throw Error('Foreign integration scope');
  const gate = task.capture.components[owner]!.activityFlow.verification;
  const activities = gate
    ? [gate.after]
    : node.steps.filter((step) => executesStep(node, step)).map((step) => step.activity);
  if (!activities.length) throw Error('Missing contribution verification for ' + owner);
  return activities.flatMap((activity) => {
    const scope = {
      owner,
      activity,
      activityVerification: { mode: 'revalidation' as const, milestone: node.id },
    };
    return [scope, ...affectedConsumers(task, node, scope)];
  });
}
