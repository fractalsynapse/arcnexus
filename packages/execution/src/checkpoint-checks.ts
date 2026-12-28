import { z } from 'zod';
import { stackServiceName } from '../../foundation/src/runtime-image.js';
import { checkpointGrants, runSelectedCheck } from './project-tools.js';
import { taskCommands } from './task-commands.js';
import { git, gitChangedPaths } from './git.js';
import type { HostTask } from './index.js';
import { inCheckCheckout, retainCommit } from './landed-checks.js';
import { taskRepository } from './repository.js';
import type { CheckContext } from './run-check.js';

const oid = z.string().regex(/^[a-f0-9]{40}$/);
const checkpoint = z.strictObject({ commit: oid, tree: oid });
const scope = z.strictObject({
  command: z.string().nonempty(),
  service: stackServiceName,
  owner: z.string().min(1),
  activity: z.string().min(1),
});
export const checkpointCheckRequest = z.strictObject({
  branch: z.string().min(1),
  producer: checkpoint,
  candidate: checkpoint,
  retained: checkpoint,
  fixturePaths: z.array(z.string().min(1)),
  checks: z.array(scope).nonempty(),
});
export type CheckpointCheckRequest = z.infer<typeof checkpointCheckRequest>;

/** Run the approved scopes on the detached checkpoint without mutating the retained work branch. */
export async function verifyCheckpointChecks(
  task: HostTask,
  input: CheckpointCheckRequest,
  signal: AbortSignal,
) {
  const root = await validateCheckpoint(task, input, signal);
  const checks = await inCheckCheckout(
    task,
    root,
    input.candidate.commit,
    'checkpoint',
    (worktree) =>
      checkScopes(task, checkpointContext(task, input.candidate, worktree), input.checks, signal),
  );
  await assertBranch(task, input, signal);
  const observation = { ...input, authority: task.capture.source.revision, checks };
  return {
    ...observation,
    evidence: task.store('checkpoint-verification.json', JSON.stringify(observation)),
  };
}

/** Check the live work ref and full approved lineage even when detached evidence is reusable. */
export async function validateCheckpoint(
  task: HostTask,
  input: CheckpointCheckRequest,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  task.journal.assertWriter();
  await assertBranch(task, input, signal);
  const root = await confirmCheckpoint(task, input, signal);
  signal.throwIfAborted();
  return root;
}

/** Bind each object to the retained lineage and allow only the explicitly approved fixture changes. */
async function confirmCheckpoint(
  task: HostTask,
  input: CheckpointCheckRequest,
  signal: AbortSignal,
) {
  const { producer, candidate, retained, fixturePaths } = input;
  const root = task.capture.source.root;
  for (const { commit, tree } of [producer, candidate, retained]) {
    await retainCommit(task, commit, signal);
    if (git(root, 'rev-parse', commit + '^{tree}') !== tree)
      throw new Error('Checkpoint tree differs from the approved tree: ' + commit);
  }
  for (const [old, next] of [
    [task.capture.source.revision, producer.commit],
    [producer.commit, candidate.commit],
    [candidate.commit, retained.commit],
  ])
    git(root, 'merge-base', '--is-ancestor', old!, next!);
  const changes = gitChangedPaths(root, producer.commit, candidate.commit);
  if (changes.some((path) => !fixturePaths.includes(path)))
    throw new Error('Replacement checkpoint changes an unapproved path');
  return root;
}

/** Match the same writable work branch before and after detached verification. */
async function assertBranch(task: HostTask, input: CheckpointCheckRequest, signal: AbortSignal) {
  const policy = task.capture.project.delivery;
  if ([policy?.baseBranch, policy?.protectedBranch, 'main'].includes(input.branch))
    throw new Error('Checkpoint verification requires an issue work branch');
  if ((await taskRepository(task, signal).remoteHead(input.branch)) !== input.retained.commit)
    throw new Error('The retained work branch no longer matches the approved head');
}

/** Run the selected activities through the same captured dispatcher as their normal checks. */
async function checkScopes(
  task: HostTask,
  context: CheckContext,
  scopes: CheckpointCheckRequest['checks'],
  signal: AbortSignal,
) {
  const results = [];
  for (const scope of scopes) {
    task.journal.assertWriter();
    const grants = checkpointGrants(context.capture, scope);
    const runtime = await taskCommands(task, context, grants, signal);
    const [result] = await runSelectedCheck(context.capture, grants, {
      ...runtime,
      signal,
      worktree: context.worktree!,
    });
    if (
      !result ||
      result.status !== 0 ||
      result.diagnostic ||
      result.stack?.service !== scope.service
    )
      throw new Error(
        'Checkpoint check did not pass: ' + scope.command + '. Evidence: ' + result?.log,
      );
    results.push({ scope, result });
  }
  return results;
}

/** Keep detached observations separate from the active checkout's evidence and check cache. */
function checkpointContext(
  task: HostTask,
  candidate: z.infer<typeof checkpoint>,
  worktree: string,
): CheckContext {
  return {
    capture: task.capture,
    config: task.config,
    worktree,
    artifact: (name) => task.artifact('checkpoint-' + name),
    note: (observation) => task.note({ checkpointCheck: { ...candidate, observation } }),
    observations: () => [],
  };
}
