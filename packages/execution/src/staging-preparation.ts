import { isDeepStrictEqual } from 'node:util';
import { taskRepository } from './repository.js';
import { validateCapture, type Architecture, type Capture } from '../../architecture/src/index.js';
import { executesStep, type Milestone } from '../../direction/src/index.js';
import { mergeCheckpoint, observePreparedPublication } from './prepared-recovery.js';
import { stagingRepair } from './staging-repair.js';
import { validateRetainedWork } from './architecture-adoption.js';
import { git, gitChangedPaths } from './git.js';
import { requiresArchitectureApproval } from './edits.js';
import type { HostTask } from './index.js';
import { checkFailureSignature, verifyAssignmentActivity } from './steward-check.js';
import {
  failedLandingAdoption,
  failedChildLanding,
  requireUnchangedAuthority,
  retainedFailedLanding,
  type StagingPreparation,
} from './landed-authority.js';

/** Prepare a repair only when the failed landing remains part of the observed staging history. */
export async function prepareLandedRepair(
  task: HostTask,
  architecture: Architecture,
  landing: string,
  signal: AbortSignal,
) {
  const repository = taskRepository(task, signal);
  const revision = await repository.remoteHead(task.config.base);
  if (!revision) throw new Error('The current staging revision is unavailable for repair');
  const { root } = task.config.capture.source;
  await repository.retainRevision(root, revision);
  await refreshPreparedStaging(
    task,
    architecture,
    { expected: task.config.capture.source.revision, revision, landing },
    signal,
  );
}

/** Reconcile the exact candidate and issue branch against the latest observed staging. */
export async function refreshPreparedStaging(
  task: HostTask,
  architecture: Architecture,
  change: StagingPreparation,
  signal: AbortSignal,
) {
  if (!task.journal.parallelPublication || !task.issue || !task.worktree)
    throw new Error('Preparation requires a retained hosted task workspace and its issue');
  if (change.revision === task.config.capture.source.revision) return;
  if (change.expected !== task.config.capture.source.revision)
    throw new Error('The retained staging refresh does not match this candidate');
  const landing =
    change.landing ??
    retainedFailedLanding(task, change.expected) ??
    failedChildLanding(task, change.expected);
  const capture = await compatibleStaging(task, architecture, change.revision, signal, landing);
  await requireStagingHead(task, change.revision, signal);
  if (!landing) await observePreparedPublication(task, signal);
  const parent = git(task.worktree, 'rev-parse', 'HEAD');
  const tree = mergeCheckpoint(task, change.expected, parent, change.revision);
  task.note({ stagingPreparation: { ...change, landing, preview: { parent, tree } } });
  task.cleanup();
  task.capture = task.config.capture = capture;
  await task.setupWorkspace(task.issue, signal);
}

/** Reapply a durable preparation intent after interruption without changing the admission identity. */
export async function restorePreparedStaging(
  task: HostTask,
  architecture: Architecture,
  signal: AbortSignal,
) {
  if (!task.journal.parallelPublication) return;
  const history = task.observations<{
    stagingPreparation?: StagingPreparation;
    baseRevision?: string;
  }>();
  const preparation = history.findLast((event) => event.stagingPreparation)?.stagingPreparation;
  if (!preparation) return;
  const secured = history.findLast((event) => event.baseRevision)?.baseRevision;
  const { revision } = preparation;
  if (revision === task.config.capture.source.revision) return;
  if (secured === revision && deferredBase(task, revision)) return;
  if (
    secured !== revision &&
    (await taskRepository(task, signal).remoteHead(task.config.base)) !== revision
  )
    return;
  const capture = await compatibleStaging(
    task,
    architecture,
    revision,
    signal,
    preparation.landing,
  );
  task.capture = task.config.capture = capture;
}

/** Refuse changed authority and fetch only the immutable staging observation. */
export async function compatibleStaging(
  task: HostTask,
  architecture: Architecture,
  revision: string,
  signal: AbortSignal,
  landing?: string,
) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Invalid observed staging revision');
  const before = task.config.capture;
  const { root } = before.source;
  try {
    git(root, 'cat-file', '-e', `${revision}^{commit}`);
  } catch {
    await taskRepository(task, signal).retainRevision(root, revision);
  }
  requireDescendant(before, before.source.revision, revision);
  const next = architecture.capture(root, revision);
  requirePreparedAuthority(task, architecture, before, next, landing);
  validateRetainedWork(task, next);
  return next;
}

/** Preserve the normal authority gate except for the exact approved recovery or landed adoption. */
function requirePreparedAuthority(
  task: HostTask,
  architecture: Architecture,
  before: Capture,
  next: Capture,
  landing?: string,
) {
  const { revision } = next.source;
  const { root } = before.source;
  const adoption = landing && failedLandingAdoption(task, landing, revision);
  if (adoption && landing) {
    const adopted = architecture.capture(root, adoption.revision);
    const landed = architecture.capture(root, landing);
    requireUnchangedAuthority(adopted, landed);
    requireUnchangedAuthority(landed, next);
  } else if (
    task.config.stagingRecovery?.revision === revision &&
    (task.config.stagingRecovery.prior.revision === before.source.revision ||
      deferredBase(task, before.source.revision))
  )
    validateRecoveryDelta(task, before, next);
  else requireUnchangedAuthority(before, next);
}

/** Recheck protected paths on both captured models, using the actual checked Git delta. */
function validateRecoveryDelta(task: HostTask, before: Capture, next: Capture) {
  if (!task.worktree) throw new Error('Staging recovery requires the retained issue worktree');
  const protectedPath = gitChangedPaths(task.worktree, before.source.revision, 'HEAD').find(
    (path) =>
      requiresArchitectureApproval(before, path) || requiresArchitectureApproval(next, path),
  );
  if (protectedPath)
    throw new Error(
      `Staging recovery requires exact approval for retained protected path: ${protectedPath}`,
    );
  validateCapture(next);
  requireUnchangedAuthority(before, next, 'staging');
  if (!isDeepStrictEqual(recoveryAuthority(before), recoveryAuthority(next)))
    throw new Error('Reconcile the changed staging authority before retrying: project settings');
  for (const [owner, component] of Object.entries(before.components))
    for (const activity of Object.keys(component.activities))
      if (
        !isDeepStrictEqual(
          before.inspectVerification(owner, activity),
          next.inspectVerification(owner, activity),
        )
      )
        throw new Error(
          'Reconcile the changed staging authority before retrying: ' + owner + '/' + activity,
        );
}

/** Only the staging check policy and provisioning may change under the trusted binding. */
function recoveryAuthority({ project }: Capture) {
  return {
    ...project,
    checks: { ...project.checks, staging: undefined },
    capabilities: { ...project.capabilities, environments: undefined },
  };
}

/** Refuse a staging rewrite rather than inheriting a different engineering history. */
function requireDescendant(capture: Capture, basedOn: string, revision: string) {
  if (git(capture.source.root, 'merge-base', basedOn, revision) !== basedOn)
    throw new Error(
      'The observed staging head does not descend from the retained engineering base',
    );
}

/** Refresh configured steward verification before assembling the rebased candidate for independent review. */
export async function verifyPreparedStaging(task: HostTask, signal: AbortSignal) {
  if (!task.journal.parallelPublication || !task.worktree) return;
  const history = task.observations<{
    stagingPreparation?: StagingPreparation;
    stagingPreparationVerified?: { revision: string; tree: string };
  }>();
  const revision = history.findLast((event) => event.stagingPreparation)?.stagingPreparation
    ?.revision;
  if (!revision || revision !== task.capture.source.revision) return;
  const tree = git(task.worktree, 'rev-parse', 'HEAD^{tree}');
  const verified = history.findLast(
    (event) => event.stagingPreparationVerified,
  )?.stagingPreparationVerified;
  if (verified?.revision === revision && verified.tree === tree) return;
  await verifyCompletedActivities(task, revision, tree, signal);
  task.note({ stagingPreparationVerified: { revision, tree } });
}

/** Reuse the captured operations and expectations of completed activities without replaying agent work. */
async function verifyCompletedActivities(
  task: HostTask,
  revision: string,
  tree: string,
  signal: AbortSignal,
) {
  const scopes = completedScopes(task);
  for (const { milestone, activity } of scopes.values()) {
    const scope = { owner: milestone.owner, activity };
    const failure = await verifyAssignmentActivity(
      task,
      milestone,
      { ...scope, activityVerification: { mode: 'revalidation' } },
      signal,
    );
    if (!failure) continue;
    const signature = checkFailureSignature(failure.log, task);
    throw stagingRepair(
      task,
      JSON.stringify([revision, tree, scope, failure.id, signature]),
      [
        {
          ...scope,
          reason: `Recheck ${scope.owner}/${scope.activity} against moved staging: ${failure.id} failed`,
        },
      ],
      [failure.log],
    );
  }
}

/** Select every captured owner and step whose milestone already completed. */
function completedScopes(task: HostTask) {
  const history = task.history();
  const plan = history.findLast((event) => 'plan' in event)?.plan;
  const position = history.findLast((event) => 'position' in event)?.position;
  const scopes = new Map<string, { milestone: Milestone; activity: string }>();
  for (const milestone of plan?.milestones.slice(0, position?.completed ?? 0) ?? [])
    for (const step of milestone.steps)
      if (executesStep(milestone, step))
        scopes.set(JSON.stringify([milestone.id, step.activity]), {
          milestone,
          activity: step.activity,
        });
  return scopes;
}

/** Recognize a trusted deferral for the same receipt and a previously secured base. */
export function deferredBase(task: HostTask, revision: string) {
  const current = task.config.stagingRecovery;
  if (!current || current.revision === revision) return false;
  return task
    .observations<{ stagingRecoveryDeferred?: HostTask['config']['stagingRecovery'] }>()
    .some(
      ({ stagingRecoveryDeferred: prior }) =>
        prior?.revision === revision &&
        prior.receipt === current.receipt &&
        prior.execution === current.execution &&
        isDeepStrictEqual(prior.publication, current.publication),
    );
}

/** A moved upstream needs a new approved binding before this receipt can advance. */
export async function requireStagingHead(task: HostTask, revision: string, signal: AbortSignal) {
  if ((await taskRepository(task, signal).remoteHead(task.config.base)) === revision) return;
  const recovery = task.config.stagingRecovery;
  if (!recovery)
    throw new Error('Observe the new staging head before retrying candidate preparation');
  if (revision === recovery.revision) task.note({ stagingRecoveryDeferred: recovery });
  throw new Error(
    'Staging moved after Retry was authorized. The original checkpoint is still retained.',
  );
}
