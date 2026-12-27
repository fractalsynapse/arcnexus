import { inspectMerge } from './prepared-recovery.js';
import { incomingDiff } from './staging-repair.js';
import { git } from './git.js';
import type { HostTask } from './index.js';
import { currentContribution, type ContributionWorkspace } from './milestone-workspace.js';
import { checkpointRecord } from './record-changes.js';

export interface Integration {
  kind: 'integrated';
  node: string;
  owner: string;
  branch: string;
  source: string;
  head: string;
  parent: string;
  tree: string;
  base: string;
}
interface History {
  integrationIntent?: Integration;
  milestoneIntegrated?: Integration;
  checkpoint?: { head: string };
}

function target(task: HostTask) {
  const { worktree, branch } = task;
  if (
    currentContribution(task) ||
    !worktree ||
    !branch ||
    git(worktree, 'branch', '--show-current') !== branch
  )
    throw Error('Integration requires the central task checkout');
  task.journal.assertWriter();
  return worktree;
}

/** Compare exact heads and compute a merge without touching the task index. */
function merged(space: ContributionWorkspace, parent: string, source: string) {
  const { task, branch } = space;
  const root = task.capture.source.root;
  const base = git(root, 'merge-base', '--all', source, parent);
  if (!base || base.includes('\n')) throw Error('Ambiguous contribution ancestry');
  const result = inspectMerge(task, base, source, parent, branch);
  if (result.kind === 'clean') return result;
  const { paths } = result;
  const patch = incomingDiff(root, base, parent, paths);
  task.note({
    contributionBranch: branch,
    contributionConflict: { checkpoint: source, revision: parent, paths },
  });
  return {
    ...result,
    diagnostic: [
      result.diagnostic,
      'Review the incoming changes below. Return to the owning activity for a checked resolution preserving both contributions.',
      patch,
    ].join('\n'),
  };
}

/** Preserve both source identities while allowing an evidenced no-change contribution. */
function propose(space: ContributionWorkspace, source: string, parent: string, tree: string) {
  const { task, binding } = space;
  const root = target(task);
  const record =
    tree === git(root, 'rev-parse', parent + '^{tree}')
      ? undefined
      : checkpointRecord(task, parent, tree);
  const head = record
    ? git(root, 'commit-tree', tree, '-p', parent, '-p', source, '-m', record.text)
    : parent;
  const integration: Integration = {
    kind: 'integrated',
    node: binding.id,
    owner: binding.owner,
    base: binding.base,
    branch: space.branch,
    source,
    parent,
    head,
    tree,
  };
  const previous =
    task.observations<History>().findLast((event) => event.checkpoint)?.checkpoint?.head ?? '';
  return { integration, checkpoint: record && { head, parent, previous, record } };
}

/** Inspect only trusted checkpoint identities, including a previously acknowledged integration. */
export function prepareContribution(space: ContributionWorkspace, source: string) {
  const { task, binding } = space;
  const root = target(task);
  if (space.verifiedHead() !== source) throw Error('Verified contribution changed');
  const prior = task
    .observations<History>()
    .findLast(
      (e) => e.integrationIntent?.branch === space.branch && e.integrationIntent.source === source,
    )?.integrationIntent;
  if (prior) {
    recoverIntegration(task);
    if (git(root, 'merge-base', 'HEAD', prior.head) !== prior.head)
      throw Error('Lost integration checkpoint');
    return prior;
  }
  if (git(root, 'status', '--porcelain')) throw Error('Dirty task checkout before integration');
  const parent = git(root, 'rev-parse', 'HEAD');
  const result = merged(space, parent, source);
  if (result.kind === 'conflict') return result;
  const { integration, checkpoint } = propose(space, source, parent, result.tree);
  return {
    kind: 'prospective' as const,
    head: integration.head,
    changed: parent !== binding.base,
    apply: () => apply(space, integration, checkpoint),
  };
}

/** The actual ref update is synchronous and fenced. Checks run outside this critical section. */
function apply(
  space: ContributionWorkspace,
  integration: Integration,
  checkpoint: ReturnType<typeof propose>['checkpoint'],
) {
  const { task } = space;
  const root = target(task);
  if (space.verifiedHead() !== integration.source)
    throw Error('Verified contribution changed before integration');
  if (git(root, 'rev-parse', 'HEAD') !== integration.parent) return;
  if (git(root, 'status', '--porcelain')) throw Error('Dirty task checkout during integration');
  task.note({ integrationIntent: integration, ...(checkpoint && { checkpoint }) });
  recoverIntegration(task);
  return integration;
}

/** Reconcile the journal, task ref and clean index after an interrupted compare-and-swap. */
export function recoverIntegration(task: HostTask) {
  const events = task.observations<History>();
  const last = events.findLast((event) => event.integrationIntent || event.milestoneIntegrated);
  const intent = last?.integrationIntent;
  if (!intent) return;
  const root = target(task);
  const { head, parent, tree } = intent;
  const current = git(root, 'rev-parse', 'HEAD');
  if (current !== parent && current !== head) throw Error('Task head changed during integration');
  if (git(root, 'rev-parse', head + '^{tree}') !== tree) throw Error('Integration tree changed');
  const index = git(root, 'write-tree');
  if (index !== tree && index !== git(root, 'rev-parse', parent + '^{tree}'))
    throw Error('Unrecorded task index during integration');
  if (git(root, 'diff', '--name-only') || git(root, 'ls-files', '--others', '--exclude-standard'))
    throw Error('Unrecorded edits during integration');
  if (current !== head) git(root, 'update-ref', 'refs/heads/' + task.branch, head, parent);
  if (index !== tree) git(root, 'read-tree', '-m', '-u', parent, head);
  if (git(root, 'status', '--porcelain'))
    throw Error('Integration checkout differs from approved tree');
  task.note({ milestoneIntegrated: intent });
}
