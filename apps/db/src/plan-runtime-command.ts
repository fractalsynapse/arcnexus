import { readFileSync } from 'node:fs';
import type { Context } from 'cordis';
import { Architecture } from '../../../packages/architecture/src/index.js';
import { boundBranchHead } from '../../../packages/collaboration/src/index.js';
import {
  architectRuntimeApproval,
  planRuntimeApproval,
} from '../../../packages/coordination/src/index.js';

/** Verify the captured repository and current staging before recording an approved replacement. */
export async function adoptRuntimeCommand(
  command: 'adopt-plan-runtime' | 'adopt-architect-runtime',
  setup: Context['databaseSetup'],
  checkout: string,
  approvalFile: string,
) {
  const decision: unknown = JSON.parse(readFileSync(approvalFile, 'utf8'));
  const architect =
    command === 'adopt-architect-runtime' ? architectRuntimeApproval.parse(decision) : undefined;
  const approval = architect ?? planRuntimeApproval.parse(decision);
  const { source, project } = new Architecture().capture(checkout, approval.revision);
  const branch = project.delivery?.baseBranch;
  if (!branch || branch === 'main' || branch === project.delivery?.protectedBranch)
    throw new Error('The captured project has no verified staging branch');
  const staging = await boundBranchHead({ directory: source.root, remote: source.remote }, branch);
  if (!staging) throw new Error('The current staging revision is unavailable');
  if (architect) {
    if (architect.landing.target !== branch) throw Error('Unexpected staging target');
    return setup.adoptArchitectRuntime(source.remote, staging, approval);
  }
  return setup.adoptPlanRuntime(source.remote, staging, approval);
}
