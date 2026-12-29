import { inspectMerge } from './prepared-recovery.js';
import { incomingDiff } from './staging-repair.js';
import { committedDiff, git } from './git.js';
import type { HostTask } from './index.js';
import { currentContribution, type ContributionWorkspace } from './milestone-workspace.js';
import { checkpointRecord } from './record-changes.js';

export interface Integration {
  kind: 'integrated';
  recipient?: string;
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

/** Hold a verified contribution on its private ref for the named requester.
 * Only the requester may submit their combined result for task publication. */
function handoff(space: ContributionWorkspace, source: string, recipient: string) {
  const { task, binding, branch } = space;
  const integration: Integration = {
    kind: 'integrated',
    recipient,
    node: binding.id,
    owner: binding.owner,
    branch,
    base: binding.base,
    source,
    head: source,
    parent: binding.base,
    tree: git(space.path, 'rev-parse', source + '^{tree}'),
  };
  return {
    kind: 'prospective' as const,
    head: source,
    changed: false,
    apply: () => {
      if (space.verifiedHead() !== source) throw Error('Changed supplier contribution');
      const previous = task
        .observations<History>()
        .findLast((e) => e.milestoneIntegrated?.branch === branch)?.milestoneIntegrated;
      if (previous && (previous.source !== source || previous.recipient !== recipient))
        throw Error('Changed supplier return');
      if (!previous) integrated(task, space.path, integration);
      return integration;
    },
  };
}

/** Inspect only trusted checkpoint identities, including a previously acknowledged integration. */
export function prepareContribution(space: ContributionWorkspace, source: string) {
  const { task, binding } = space;
  const root = target(task);
  if (space.verifiedHead() !== source) throw Error('Verified contribution changed');
  if (binding.checkpointFrom) return handoff(space, source, binding.checkpointFrom);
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
    changed: parent !== binding.base || needsJointCheck(space, result.tree),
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
  const last = events.findLast(
    (event) =>
      event.integrationIntent ||
      (event.milestoneIntegrated && !event.milestoneIntegrated.recipient),
  );
  const intent = last?.integrationIntent;
  if (!intent) return;
  const root = target(task);
  applyMerge(root, task.branch!, intent);
  integrated(task, root, intent);
}

function integrated(task: HostTask, root: string, intent: Integration) {
  const diff = committedDiff(root, intent.parent, intent.head);
  task.note({ milestoneIntegrated: { ...intent, diff } });
}

/** Apply only a recorded merge to a clean checkout, including a crash between ref and index. */
function applyMerge(
  root: string,
  branch: string,
  intent: Pick<Integration, 'head' | 'parent' | 'tree'>,
) {
  const { head, parent, tree } = intent;
  const current = git(root, 'rev-parse', 'HEAD');
  if (current !== parent && current !== head) throw Error('Task head changed during integration');
  if (git(root, 'rev-parse', head + '^{tree}') !== tree) throw Error('Integration tree changed');
  const index = git(root, 'write-tree');
  if (index !== tree && index !== git(root, 'rev-parse', parent + '^{tree}'))
    throw Error('Unrecorded task index during integration');
  if (git(root, 'diff', '--name-only') || git(root, 'ls-files', '--others', '--exclude-standard'))
    throw Error('Unrecorded edits during integration');
  if (current !== head) git(root, 'update-ref', 'refs/heads/' + branch, head, parent);
  if (index !== tree) git(root, 'read-tree', '-m', '-u', parent, head);
  if (git(root, 'status', '--porcelain'))
    throw Error('Integration checkout differs from approved tree');
}

interface Dependency {
  dependencyIntent?: Pick<Integration, 'head' | 'parent' | 'tree' | 'source' | 'branch'>;
  dependencyApplied?: string;
  milestoneClosed?: { id: string; checkpoint?: string };
  milestoneIntegrated?: Integration;
  contributionCheckpoint?: { head: string };
  contributionBranch?: string;
}

/** Replay a dependency update only on the requester named by its durable branch binding. */
function acceptDelivery(
  space: ContributionWorkspace,
  merge: NonNullable<Dependency['dependencyIntent']>,
) {
  space.task.journal.assertWriter();
  if (merge.branch !== space.branch) throw Error('Foreign dependency merge');
  space.head();
  applyMerge(space.path, space.branch, merge);
  space.task.note({ dependencyApplied: merge.head, contributionBranch: space.branch });
}

/** Preserve both owners' acceptance when further edits change the returned tree. */
function needsJointCheck(space: ContributionWorkspace, tree: string) {
  return space.task
    .observations<History>()
    .some(
      ({ milestoneIntegrated: proof }) =>
        proof?.recipient === space.binding.id && proof.tree !== tree,
    );
}

function confirmDelivery(
  space: ContributionWorkspace,
  proof: Integration | undefined,
  delivery: string,
) {
  if (!proof || proof.head !== delivery) return false;
  const root = target(space.task);
  if (proof.recipient !== space.binding.id)
    return git(root, 'merge-base', delivery, 'HEAD') === delivery;
  return (
    proof.source === delivery &&
    git(root, 'rev-parse', 'refs/heads/' + proof.branch) === delivery &&
    git(root, 'merge-base', proof.base, space.dependencyHead()) === proof.base
  );
}

/** Refresh only graph prerequisites closed after this requester was dispatched. */
export function receiveDeliveries(space: ContributionWorkspace, parents: readonly string[]) {
  const { task } = space;
  const history = task.observations<Dependency>();
  const pending = history.findLast(
    (e) => e.contributionBranch === space.branch && (e.dependencyIntent || e.dependencyApplied),
  );
  if (pending?.dependencyIntent) acceptDelivery(space, pending.dependencyIntent);
  for (const id of parents) {
    const delivery = history.findLast((e) => e.milestoneClosed?.id === id)?.milestoneClosed
      ?.checkpoint;
    if (!delivery) continue;
    const proof = history.findLast((e) => e.milestoneIntegrated?.node === id)?.milestoneIntegrated;
    const root = target(task);
    if (!confirmDelivery(space, proof, delivery))
      throw Error('Unconfirmed supplier integration: ' + id);
    if (git(root, 'merge-base', space.dependencyHead(), delivery) === delivery) continue;
    const parent = space.verifiedHead();
    const result = merged(space, delivery, parent);
    if (result.kind === 'conflict') return result.diagnostic;
    recordDependency(space, parent, delivery, result.tree);
  }
}

/** Record both parents before mutating the existing worktree. Never rebase the regression baseline. */
function recordDependency(
  space: ContributionWorkspace,
  parent: string,
  source: string,
  tree: string,
) {
  const { task, branch, path } = space;
  const record = checkpointRecord(task, parent, tree, undefined, source);
  const head = git(path, 'commit-tree', tree, '-p', parent, '-p', source, '-m', record.text);
  const merge = { branch, head, parent, source, tree };
  const previous =
    task
      .observations<Dependency>()
      .findLast((e) => e.contributionBranch === branch && e.contributionCheckpoint)
      ?.contributionCheckpoint?.head ?? '';
  task.note({
    dependencyIntent: merge,
    contributionBranch: branch,
    contributionCheckpoint: { head, parent, previous, record },
  });
  acceptDelivery(space, merge);
}
