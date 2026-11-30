import { AgentActivityHold } from '../../agent/src/index.js';
import { StagingRepairRequired } from '../../workflow/src/index.js';
import type { Milestone } from '../../direction/src/index.js';
import { team } from '../../team/src/index.js';
import type { HostTask } from './index.js';
import { git, gitBlob, replaceTreeFiles, type GitTreeFile } from './git.js';
import { digest, requiresArchitectureApproval, type ObservedEdit } from './edits.js';

interface Finding {
  owner: string;
  activity: string;
  reason: string;
}

/** Bind each staging finding to the accepted owner and original applicable criteria. */
export function stagingRepair(
  task: HostTask,
  identity: string,
  required: readonly Finding[],
  evidence: readonly string[],
) {
  const plan = task.history().findLast((event) => 'plan' in event)?.plan;
  const selected = required.flatMap((finding) =>
    acceptedFindings(task, plan?.milestones ?? [], finding),
  );
  const missing = required.find(
    ({ owner }) => !selected.some((finding) => finding.owner === owner),
  );
  if (missing)
    return new AgentActivityHold(
      `No accepted, editable staging repair for ${missing.owner}: ${missing.reason}`,
      evidence,
    );
  const findings = [
    ...new Map(
      selected.map((item) => [JSON.stringify([item.owner, item.criterion]), { ...item, evidence }]),
    ).values(),
  ];
  return new StagingRepairRequired(
    required.map(({ reason }) => reason).join('\n'),
    evidence,
    identity,
    findings,
  );
}

/** Select the original owning criteria and prefer the activity that observed the failure. */
function acceptedFindings(
  task: HostTask,
  milestones: readonly Milestone[],
  { owner, activity, reason }: Finding,
) {
  const component = task.capture.components[owner];
  if (
    !['documentation', 'testing', 'implementation'].some(
      (step) => component?.activities[step]?.profile,
    )
  )
    return [];
  const owned = milestones.filter((milestone) => milestone.owner === owner);
  const matching = owned.flatMap(({ steps }) =>
    steps
      .filter((step) => step.activity === activity && !step.inapplicable)
      .flatMap(({ checklist }) => checklist.flatMap(({ criteria }) => criteria)),
  );
  const criteria = matching.length
    ? matching
    : owned.flatMap(({ criteria }) => criteria.map(({ id }) => id));
  return criteria.map((criterion) => ({ owner, criterion, reason }));
}

export interface Conflict {
  checkpoint: string;
  revision: string;
  paths: readonly string[];
}

/** Use checked repairs of every unresolved file to produce a tree without Git conflict markers. */
export function resolvedConflictTree(task: HostTask, current: Conflict, tree: string) {
  const history = task.observations<{
    stagingConflict?: Conflict & { identity: string };
    stagingRepair?: string;
    owner?: string;
    edits?: readonly ObservedEdit[];
  }>();
  const prior = history.findLastIndex(
    ({ stagingConflict }) =>
      stagingConflict?.revision === current.revision &&
      current.paths.every((path) => stagingConflict.paths.includes(path)),
  );
  const conflict = history[prior]?.stagingConflict;
  const root = task.capture.source.root;
  if (
    !conflict ||
    git(root, 'merge-base', current.checkpoint, conflict.checkpoint) !== conflict.checkpoint
  )
    return;
  const approved = history.findIndex(
    (event, index) => index > prior && event.stagingRepair === conflict.identity,
  );
  if (approved < 0) return;
  const subsequent = history.slice(approved + 1);
  const files = current.paths.map((path) =>
    checkedResolution(task, current.checkpoint, tree, path, subsequent),
  );
  if (files.every((file): file is GitTreeFile => file !== undefined))
    return replaceTreeFiles(root, tree, files);
}

/** Validate the committed file against the owning steward's exact post-conflict checked write. */
function checkedResolution(
  task: HostTask,
  checkpoint: string,
  tree: string,
  path: string,
  events: readonly { owner?: string; edits?: readonly ObservedEdit[] }[],
) {
  const found = team.ownerFor(Object.values(task.capture.components), path);
  if (found.kind !== 'owned' || requiresArchitectureApproval(task.capture, path)) return;
  const checked = events
    .filter((event) => event.owner === found.owner.id)
    .flatMap((event) => event.edits ?? [])
    .findLast((edit) => edit.path === path);
  if (!checked || checked.before === checked.after) return;
  const root = task.capture.source.root;
  const source = treeFile(root, checkpoint, path);
  if (!source) return checked.after === null ? { path } : undefined;
  if (!source.regular || checked.after !== digest(gitBlob(root, source.blob))) return;
  const merged = treeFile(root, tree, path);
  if (!merged || merged.regular)
    return { path, entry: { mode: merged?.mode ?? source.mode, blob: source.blob } };
}

/** Preserve a path-resolved conflict and the incoming bytes without changing the issue worktree. */
export function stagingConflict(
  task: HostTask,
  expected: string,
  checkpoint: string,
  revision: string,
  paths: readonly string[],
  diagnostic: string,
) {
  const root = task.capture.source.root;
  const evidence = [task.store('staging-conflict.log', diagnostic)];
  for (const path of paths) requireRegularConflict(root, checkpoint, revision, path, evidence);
  const required = conflictOwners(task, paths, evidence);
  const patch = git(
    root,
    '--literal-pathspecs',
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--binary',
    expected,
    revision,
    '--',
    ...paths,
  );
  evidence.push(task.store('incoming-staging.diff', patch));
  const candidate = git(root, '--literal-pathspecs', 'ls-tree', '-z', checkpoint, '--', ...paths);
  const identity = JSON.stringify([revision, paths, candidate]);
  task.note({ stagingConflict: { checkpoint, revision, paths, identity } });
  return stagingRepair(task, identity, required, evidence);
}

/** Distinguish ordinary checked files from structural conflicts that cannot be safely rewritten. */
function requireRegularConflict(
  root: string,
  checkpoint: string,
  revision: string,
  path: string,
  evidence: readonly string[],
) {
  const sides = [treeFile(root, checkpoint, path), treeFile(root, revision, path)].filter(
    (entry) => entry !== undefined,
  );
  if (!sides.length || sides.some((entry) => !entry.regular))
    throw new AgentActivityHold(
      `Reconcile the structural staging conflict in ${path} before retrying`,
      evidence,
    );
}

/** Read the exact path entry and identify the modes supported by checked file edits. */
function treeFile(root: string, revision: string, path: string) {
  const raw = git(root, '--literal-pathspecs', 'ls-tree', revision, '--', path);
  if (!raw) return;
  const [mode, type, blob] = raw.split('	')[0]!.split(' ');
  if (!mode || !blob) throw new Error(`Invalid Git tree entry for ${path}`);
  return { mode, blob, regular: type === 'blob' && ['100644', '100755'].includes(mode) };
}

/** Resolve each conflicting path using the same ownership rules as checked editing. */
function conflictOwners(task: HostTask, paths: readonly string[], evidence: readonly string[]) {
  const byOwner = new Map<string, string[]>();
  for (const path of paths) {
    const found = team.ownerFor(Object.values(task.capture.components), path);
    if (found.kind !== 'owned' || requiresArchitectureApproval(task.capture, path))
      throw new AgentActivityHold(
        `No unique authorized steward can resolve the staging conflict in ${path}`,
        evidence,
      );
    const owned = byOwner.get(found.owner.id) ?? [];
    owned.push(path);
    byOwner.set(found.owner.id, owned);
  }
  return Array.from(byOwner, ([owner, files]) => ({
    owner,
    activity: 'implementation',
    reason: `Resolve the staging conflict in ${files.join(', ')} while retaining the incoming changes and the original acceptance. The incoming staging diff is in the evidence.`,
  }));
}
