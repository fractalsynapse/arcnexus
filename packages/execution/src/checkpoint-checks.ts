import { z } from 'zod';
import { operationID } from '../../architecture/src/index.js';
import { checkCommand } from './check.js';
import { git, gitChangedPaths } from './git.js';
import type { HostTask } from './index.js';
import { inCheckCheckout, retainCommit } from './landed-checks.js';
import { taskRepository } from './repository.js';
import { runCheck, type CheckContext } from './run-check.js';

const oid = z.string().regex(/^[a-f0-9]{40}$/);
const checkpoint = z.strictObject({ commit: oid, tree: oid });
const scope = z.strictObject({
  id: z.string().min(1),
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
  task.journal.assertWriter();
  await assertBranch(task, input, signal);
  const root = await confirmCheckpoint(task, input, signal);
  const checks = await inCheckCheckout(
    task,
    root,
    input.candidate.commit,
    'checkpoint',
    (worktree) =>
      checkScopes(checkpointContext(task, input.candidate, worktree), input.checks, signal),
  );
  await assertBranch(task, input, signal);
  const observation = { ...input, authority: task.capture.source.revision, checks };
  return {
    ...observation,
    evidence: task.store('checkpoint-verification.json', JSON.stringify(observation)),
  };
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
  context: CheckContext,
  scopes: CheckpointCheckRequest['checks'],
  signal: AbortSignal,
) {
  const results = [];
  for (const scope of scopes) {
    const command = nativeCommand(context, scope);
    const result = await runCheck(context, scope.id, signal, { ...scope, expected: 'pass' });
    results.push({ scope, parameters: command.parameters, result });
    if (result.status !== 0)
      throw new Error('Checkpoint check did not pass: ' + scope.id + '. Evidence: ' + result.log);
  }
  return results;
}

/** Accept only a native check actually bound to the captured owner and activity. */
function nativeCommand(context: CheckContext, { id, owner, activity }: z.infer<typeof scope>) {
  const { capture } = context;
  const binding = capture.components[owner]?.activities[activity];
  if (!binding?.operations.some((operation) => operationID(operation) === id))
    throw new Error('Checkpoint check does not match a captured activity binding');
  const command = checkCommand(capture, context.worktree!, id, owner, activity);
  if (command.stack?.action !== 'exec')
    throw new Error('Checkpoint verification requires a native Compose check');
  return command;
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
