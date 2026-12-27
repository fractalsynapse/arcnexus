import { readGit } from '../../../packages/foundation/src/index.js';
import { readFileSync } from 'node:fs';
import type { Context } from 'cordis';
import { Architecture } from '../../../packages/architecture/src/index.js';
import { boundBranchHead } from '../../../packages/collaboration/src/index.js';
import {
  architectRuntimeApproval,
  taskRuntimeApproval,
  planRuntimeApproval,
} from '../../../packages/coordination/src/index.js';

/** Verify the captured repository and current staging before recording an approved replacement. */
export async function adoptRuntimeCommand(
  command: 'adopt-task-runtime' | 'adopt-plan-runtime' | 'adopt-architect-runtime',
  setup: Context['databaseSetup'],
  checkout: string,
  approvalFile: string,
) {
  const decision: unknown = JSON.parse(readFileSync(approvalFile, 'utf8'));
  const architect =
    command === 'adopt-architect-runtime' ? architectRuntimeApproval.parse(decision) : undefined;
  const task = command === 'adopt-task-runtime' ? taskRuntimeApproval.parse(decision) : undefined;
  const approval = task ?? architect ?? planRuntimeApproval.parse(decision);
  const { source, project } = new Architecture().capture(checkout, approval.revision);
  const branch = project.delivery?.baseBranch;
  if (!branch || branch === 'main' || branch === project.delivery?.protectedBranch)
    throw new Error('The captured project has no verified staging branch');
  const staging = await boundBranchHead({ directory: source.root, remote: source.remote }, branch);
  if (!staging) throw new Error('The current staging revision is unavailable');
  const work = task ?? (architect && 'checkpoint' in architect ? architect : undefined);
  if (work)
    await requireWorkHead(source, work.checkpoint, branch, project.delivery?.protectedBranch);
  if (task) requireLocalContribution(source, task);
  if (architect) requireReviewTree(source.root, architect);
  if (task) return setup.adoptTaskRuntime(source.remote, staging, task);
  if (architect) {
    if ('landing' in architect && architect.landing.target !== branch)
      throw Error('Unexpected staging target');
    return setup.adoptArchitectRuntime(source.remote, staging, approval);
  }
  return setup.adoptPlanRuntime(source.remote, staging, approval);
}

async function requireWorkHead(
  source: { root: string; remote: string },
  checkpoint: { branch: string; head: string },
  branch: string,
  protectedBranch?: string,
) {
  const { branch: work, head } = checkpoint;
  if (
    work === branch ||
    work === 'main' ||
    work === protectedBranch ||
    (await boundBranchHead({ directory: source.root, remote: source.remote }, work)) !== head
  )
    throw Error('The task work branch must still match its approved checkpoint');
}

function requireReviewTree(
  root: string,
  architect: ReturnType<typeof architectRuntimeApproval.parse>,
) {
  if (
    'reviewTree' in architect &&
    architect.reviewTree &&
    readGit(root, 'rev-parse', '--verify', architect.checkpoint.head + '^{tree}').trim() !==
      architect.reviewTree
  )
    throw Error('The checkpoint tree differs from the rejected candidate');
}

function requireLocalContribution(
  source: { root: string; remote: string },
  task: ReturnType<typeof taskRuntimeApproval.parse>,
) {
  if ('interruptedContribution' in task && task.interruptedContribution) {
    const { head, branch: local } = task.interruptedContribution;
    if (
      !source.remote.startsWith('file://') ||
      readGit(source.root, 'rev-parse', '--verify', 'refs/heads/' + local).trim() !== head ||
      readGit(source.root, 'merge-base', head, task.checkpoint.head).trim() !== task.checkpoint.head
    )
      throw Error('Changed local contribution after interrupted verification');
  }
}
