import { AgentActivityHold } from '../../agent/src/index.js';
import { StagingRepairRequired } from '../../workflow/src/services.js';
import type { Milestone } from '../../direction/src/index.js';
import { team } from '../../team/src/index.js';
import type { HostTask } from './index.js';
import { git, gitBlob, mergeCheckedFile, replaceTreeFiles, type GitTreeFile } from './git.js';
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

interface ConflictHistory {
  stagingConflict?: Conflict & { identity: string };
  stagingRepair?: string;
  contributionBranch?: string;
  contributionConflict?: Conflict;
  owner?: string;
  edits?: readonly ObservedEdit[];
}

/** Replace Git's conflict markers with a checked repair that retains incoming changes. */
export function resolvedConflictTree(
  task: HostTask,
  current: Conflict,
  tree: string,
  expected: string,
  branch?: string,
) {
  const approved = branch
    ? contributionRepair(task, current, branch)
    : approvedConflict(task, current);
  if (!approved) return;
  const { root } = task.capture.source;
  const { checkpoint, revision } = approved.original;
  if (git(root, 'merge-base', '--all', checkpoint, revision) !== expected)
    throw new AgentActivityHold(
      'Reconcile the ambiguous staging conflict ancestry before retrying',
      [],
    );
  const files = current.paths.map((path) =>
    checkedResolution(task, current.checkpoint, tree, path, approved.edits, {
      original: checkpoint,
      base: expected,
      incoming: revision,
    }),
  );
  if (files.every((file): file is GitTreeFile => file !== undefined))
    return replaceTreeFiles(root, tree, files);
}

/** A local conflict grants no new permissions. Require a later checked write on that same branch. */
function contributionRepair(task: HostTask, current: Conflict, branch: string) {
  const history = task
    .observations<ConflictHistory>()
    .filter((e) => e.contributionBranch === branch);
  const index = history.findLastIndex(
    ({ contributionConflict: c }) =>
      c?.revision === current.revision && current.paths.every((path) => c.paths.includes(path)),
  );
  const original = history[index]?.contributionConflict;
  if (
    original &&
    git(task.capture.source.root, 'merge-base', current.checkpoint, original.checkpoint) ===
      original.checkpoint
  )
    return { original, edits: history.slice(index + 1) };
}

/** Locate the exact conflict and the subsequent accepted correction for the same staging base. */
function approvedConflict(task: HostTask, current: Conflict) {
  const history = task.observations<ConflictHistory>();
  const prior = history.findLastIndex(
    ({ stagingConflict }) =>
      stagingConflict?.revision === current.revision &&
      current.paths.every((path) => stagingConflict.paths.includes(path)),
  );
  const original = history[prior]?.stagingConflict;
  if (
    !original ||
    git(task.capture.source.root, 'merge-base', current.checkpoint, original.checkpoint) !==
      original.checkpoint
  )
    return;
  const approved = history.findIndex(
    (event, index) => index > prior && event.stagingRepair === original.identity,
  );
  if (approved >= 0) return { original, edits: history.slice(approved + 1) };
}

interface OriginalInputs {
  original: string;
  base: string;
  incoming: string;
}

/** Validate the committed file against the owning steward's exact post-conflict checked write. */
function checkedResolution(
  task: HostTask,
  checkpoint: string,
  tree: string,
  path: string,
  events: readonly ConflictHistory[],
  inputs: OriginalInputs,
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
  if (!source?.regular || checked.after !== digest(gitBlob(root, source.blob))) return;
  const merged = treeFile(root, tree, path);
  if (!merged?.regular) throw unsupportedConflict(path);
  const blob = mergeConflictFile(task, path, source.blob, inputs);
  return { path, entry: { mode: merged.mode, blob } };
}

/** Apply checked changes relative to the original issue bytes, rejecting new overlap. */
function mergeConflictFile(
  task: HostTask,
  path: string,
  repaired: string,
  revisions: OriginalInputs,
) {
  const { root } = task.capture.source;
  const original = treeFile(root, revisions.original, path);
  const incoming = treeFile(root, revisions.incoming, path);
  const base = treeFile(root, revisions.base, path);
  if (!original?.regular || !incoming?.regular || (base && !base.regular))
    throw unsupportedConflict(path);
  try {
    return mergeCheckedFile(root, {
      original: original.blob,
      incoming: incoming.blob,
      base: base?.blob,
      repaired,
    });
  } catch (error) {
    const failure = error as Error & { stdout?: Buffer; stderr?: Buffer };
    const log = [failure.message, failure.stdout?.toString(), failure.stderr?.toString()]
      .filter(Boolean)
      .join('\n');
    throw new AgentActivityHold(
      `Reconcile the checked repair with incoming staging changes in ${path} before retrying`,
      [task.store('staging-file-conflict.log', log)],
    );
  }
}

/** Keep unmergeable file types out of the text-only conflict path. */
function unsupportedConflict(path: string, evidence: readonly string[] = []) {
  return new AgentActivityHold(
    `Reconcile the structural staging conflict in ${path} before retrying`,
    evidence,
  );
}

/** Validate the actual Git conflict tuples before a same-path textual repair. */
export function textConflictPaths(
  task: HostTask,
  revisions: readonly [string, string, string],
  records: readonly string[],
  diagnostic: string,
) {
  const entries = new Map<string, Map<string, string>>();
  for (const record of records) {
    const match = /^(\d+ [a-f0-9]+) ([123])\t(.+)$/s.exec(record);
    if (!match)
      throw new AgentActivityHold(
        'Reconcile the unsupported Git staging conflict before retrying',
        [task.store('staging-conflict.log', diagnostic)],
      );
    const stages = entries.get(match[3]!) ?? new Map<string, string>();
    stages.set(match[2]!, match[1]!);
    entries.set(match[3]!, stages);
  }
  const { root } = task.capture.source;
  for (const [path, stages] of entries)
    if (!samePathConflict(root, revisions, path, stages))
      throw unsupportedConflict(path, [task.store('staging-conflict.log', diagnostic)]);
  return [...entries.keys()].sort();
}

/** Reject rename lineage, missing sides, and non-regular files before applying checked text. */
function samePathConflict(
  root: string,
  revisions: readonly [string, string, string],
  path: string,
  stages: ReadonlyMap<string, string>,
) {
  return revisions.every((revision, index) => {
    const entry = treeFile(root, revision, path);
    const stage = stages.get(String(index + 1));
    if (!entry) return index === 0 && stage === undefined;
    return entry.regular && stage === `${entry.mode} ${entry.blob}`;
  });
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
  const required = conflictOwners(task, paths, evidence);
  const patch = incomingDiff(root, expected, revision, paths);
  evidence.push(task.store('incoming-staging.diff', patch));
  const candidate = git(root, '--literal-pathspecs', 'ls-tree', '-z', checkpoint, '--', ...paths);
  const identity = JSON.stringify([revision, paths, candidate]);
  task.note({ stagingConflict: { checkpoint, revision, paths, identity } });
  return stagingRepair(task, identity, required, evidence);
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

/** Include only the exact incoming paths behind the observed Git conflict. */
export function incomingDiff(
  root: string,
  expected: string,
  revision: string,
  paths: readonly string[],
) {
  return git(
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
}
