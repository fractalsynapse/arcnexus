import { readFileSync } from 'node:fs';
import type { Context } from 'cordis';
import { Architecture } from '../../../packages/architecture/src/index.js';
import { boundBranchHead } from '../../../packages/collaboration/src/index.js';
import { planRuntimeApproval } from '../../../packages/coordination/src/index.js';

/** Verify the captured repository and current staging before recording an approved replacement. */
export async function adoptPlanRuntimeCommand(
  setup: Context['databaseSetup'],
  checkout: string,
  approvalFile: string,
) {
  const approval = planRuntimeApproval.parse(JSON.parse(readFileSync(approvalFile, 'utf8')));
  const { source, project } = new Architecture().capture(checkout, approval.revision);
  const branch = project.delivery?.baseBranch;
  if (!branch || branch === 'main' || branch === project.delivery?.protectedBranch)
    throw new Error('The captured project has no verified staging branch');
  const staging = await boundBranchHead({ directory: source.root, remote: source.remote }, branch);
  if (!staging) throw new Error('The current staging revision is unavailable');
  return setup.adoptPlanRuntime(source.remote, staging, approval);
}
