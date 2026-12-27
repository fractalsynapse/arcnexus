import type { Milestone } from '../../direction/src/index.js';
import { appliedArchitecture, approvedArchitecture } from './architecture-edits.js';
import { git, gitChangedPaths } from './git.js';
import type { HostTask } from './index.js';
import type { ArchitectureAdoption } from './landed-authority.js';

/** Narrow the Host gate only for the exact, independently approved contract checkpoint. */
export function amendmentChecks(task: HostTask, node: Milestone) {
  if (!node.contract || !node.contribution || node.catalogPaths || node.checkpointFrom) return;
  const capture = task.config.capture;
  const root = task.worktree;
  if (!root || !eligible(task, node.owner, node.contribution)) return;
  const event = approvedTree(task, root);
  if (!event) return;
  const { proposal, receipt } = approvedArchitecture(task, event.id);
  if (
    event.receipt !== receipt ||
    proposal.contribution?.assignment !== node.id ||
    proposal.contribution.owner !== node.owner ||
    git(root, 'show', '-s', '--format=%P', event.revision) !== proposal.baseline
  )
    return;
  const paths = gitChangedPaths(root, proposal.baseline, event.revision);
  if (
    !paths.includes(node.contract) ||
    paths.some(
      (path) =>
        (path !== node.contract && path !== capture.project.contractRegistry) ||
        !proposal.files.some((file) => file.path === path),
    )
  )
    return;
  return capture.inspectChecks('amendment').shell;
}

function approvedTree(task: HostTask, root: string) {
  const event = task
    .observations<{ architectureAdoption?: ArchitectureAdoption }>()
    .findLast((e) => e.architectureAdoption)?.architectureAdoption;
  if (
    !event ||
    event.revision !== task.capture.source.revision ||
    appliedArchitecture(task, event.id) !== event.revision ||
    git(root, 'rev-parse', 'HEAD') !== event.revision ||
    git(root, 'status', '--porcelain')
  )
    return;
  return event;
}

function eligible(task: HostTask, owner: string, name: string) {
  const { capture, guide, planning } = task.config;
  return (
    !guide &&
    !planning &&
    capture.project.checks?.amendment &&
    [capture, task.capture].every(
      (c) => c.components[owner]?.activityFlow.sequences?.[name]?.contractOnly,
    )
  );
}
