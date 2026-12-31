import { taskRepository, taskReview } from './repository.js';
import { AgentActivityHold } from '../../agent/src/index.js';
import { Architecture, type Capture } from '../../architecture/src/index.js';
import type { ContributorPull } from '../../collaboration/src/index.js';
import { team } from '../../team/src/index.js';
import type { TaskInput } from '../../workflow/src/index.js';
import { pathSegments, requiresArchitectureApproval } from './edits.js';
import { git } from './git.js';
import type { HostTask } from './index.js';

type Selection = NonNullable<TaskInput['contributor']>;

interface ImportedFile {
  path: string;
  owner: string;
  before: BlobIdentity | null;
  after: BlobIdentity | null;
}

interface BlobIdentity {
  mode: string;
  blob: string;
}

export interface ContributorImport {
  principal: string;
  repository: string;
  sourceRepository: string;
  pr: string;
  issue: string;
  branch: string;
  head: string;
  tree: string;
  engineeringBase: string;
  destination: { branch: string; head: string };
  files: readonly ImportedFile[];
}

/** Use only the Host-authored provenance event when binding an existing branch or PR. */
export function boundContributor(task: HostTask) {
  return task
    .observations<{ contributorImport?: ContributorImport }>()
    .find(({ contributorImport }) => contributorImport)?.contributorImport;
}

/** Verify and bind the imported bytes before a checkout, Director activation or provider mutation. */
export async function prepareContributor(task: HostTask, signal: AbortSignal) {
  const selection = task.config.contributor;
  if (!selection) return;
  const prior = boundContributor(task);
  if (prior) return retainedIssue(prior, selection);
  try {
    const { receipt, capture } = await observeImport(task, selection, signal);
    const expected = task.capture.source.revision;
    const revision = capture.source.revision;
    const issue = issueNumber(receipt);
    const report = task.store('contributor-import.json', JSON.stringify(receipt, null, 2));
    const { head, engineeringBase, branch } = receipt;
    task.note({
      contributorImport: receipt,
      ...(revision !== expected && { stagingPreparation: { expected, revision } }),
      issue,
      artifact: report,
      checkpoint: { head, parent: engineeringBase, previous: head },
      confirmed: head,
      baseRevision: engineeringBase,
      branch,
    });
    task.capture = task.config.capture = capture;
    return issue;
  } catch (cause) {
    signal.throwIfAborted();
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new AgentActivityHold('Contributor import held: ' + reason, []);
  }
}

/** Verify repository and current staging provenance independently of the submitted PR number and head. */
async function observeImport(task: HostTask, selection: Selection, signal: AbortSignal) {
  if (!task.journal.parallelPublication || !selection.principal)
    throw new Error('Requires an authenticated maintainer and a protected Host receipt');
  const provider = taskReview(task, signal);
  const { base, ...pull } = await provider.contributorPullRequest(selection.pr, task.config.base);
  if (pull.head !== selection.head)
    throw new Error('Authorize the new contributor head before retrying');
  const capture =
    base === task.capture.source.revision
      ? task.capture
      : await (
          await import('./staging-preparation.js')
        ).compatibleStaging(task, new Architecture(), base, signal);
  const { source, project } = capture;
  if (pull.branch === project.delivery?.protectedBranch || pull.sourceRepository !== source.remote)
    throw new Error('Contributor source is outside the permitted repository or branch');
  await retainHead(task, pull.head, signal);
  return { capture, receipt: receiptForTree(capture, pull, selection.principal, task.config.base) };
}

/** Bind the exact staging ancestry and observed source objects to the authenticated grant. */
function receiptForTree(
  capture: Capture,
  pull: Omit<ContributorPull, 'base'>,
  principal: string,
  target: string,
): ContributorImport {
  const { root, revision, remote } = capture.source;
  const tree = git(root, 'rev-parse', pull.head + '^{tree}');
  if (tree !== pull.tree)
    throw new Error('Contributor tree differs from the observed provider tree');
  const engineeringBase = verifiedBase(root, pull.head, revision);
  const files = contributorDelta(capture, engineeringBase, pull.head);
  if (!files.length) throw new Error('Contributor head has no changes from its engineering base');
  return {
    ...pull,
    principal,
    repository: remote,
    engineeringBase,
    files,
    destination: { branch: target, head: revision },
  };
}

/** Fetch the observed immutable object only when it is absent from this isolated checkout. */
async function retainHead(task: HostTask, head: string, signal: AbortSignal) {
  try {
    git(task.capture.source.root, 'cat-file', '-e', head + '^{commit}');
  } catch {
    await taskRepository(task, signal).retainRevision(task.capture.source.root, head);
  }
}

/** Require the contributor's unique merge base to be in staging's first-parent history. */
function verifiedBase(root: string, head: string, destination: string) {
  const base = git(root, 'merge-base', '--all', head, destination);
  if (
    !/^[a-f0-9]{40}$/.test(base) ||
    !git(root, 'rev-list', '--first-parent', destination).split('\n').includes(base)
  )
    throw new Error('Contributor head has no unique engineering base in verified staging lineage');
  return base;
}

/** Reject a retry whose selection or authenticated principal differs from retained authority. */
function retainedIssue(prior: ContributorImport, { pr, head, principal }: Selection) {
  if (!prior.pr.endsWith('/pull/' + pr) || prior.head !== head || prior.principal !== principal)
    throw new AgentActivityHold(
      'Contributor authorization does not match the retained import receipt',
      [],
    );
  return issueNumber(prior);
}

/** Keep the provider issue URL in provenance and use its number for Direction's existing issue interface. */
function issueNumber({ issue }: ContributorImport) {
  const match = /\/issues\/([1-9][0-9]*)$/.exec(issue)?.[1];
  if (!match) throw new Error('Invalid contributor issue identity');
  return match;
}

/** Validate the exact before and after mode and blob for all affected paths, including moves. */
export function contributorDelta(capture: Capture, base: string, head: string) {
  const raw = git(
    capture.source.root,
    'diff-tree',
    '-r',
    '--raw',
    '--no-commit-id',
    '--no-renames',
    '--no-abbrev',
    '-z',
    base,
    head,
    '--',
  );
  const fields = raw.split('\0');
  const files: ImportedFile[] = [];
  for (let index = 0; index < fields.length - 1; index += 2) {
    const identity = /^:(\d+) (\d+) ([a-f0-9]{40}) ([a-f0-9]{40}) [ADMT]$/.exec(fields[index]!);
    const path = fields[index + 1];
    if (!identity || !path) throw new Error('Cannot import an unknown Git delta');
    files.push({
      path,
      owner: contributorOwner(capture, path),
      before: blobIdentity(path, identity[1]!, identity[3]!),
      after: blobIdentity(path, identity[2]!, identity[4]!),
    });
  }
  return files;
}

/** Ensure a retained contributor path remains with the authorized owner after a staging change. */
export function validateContributorOwnership(task: HostTask, capture: Capture) {
  for (const file of boundContributor(task)?.files ?? [])
    if (contributorOwner(capture, file.path) !== file.owner)
      throw new AgentActivityHold('Retained contributor ownership changed: ' + file.path, []);
}

/** Match the same captured protected path and unique ownership policies as checked edits. */
function contributorOwner(capture: Capture, path: string) {
  pathSegments(path);
  const ownership = team.ownerFor(Object.values(capture.components), path);
  if (ownership.kind !== 'owned' || requiresArchitectureApproval(capture, path))
    throw new Error('Cannot import a protected, unowned or ambiguous path: ' + path);
  return ownership.owner.id;
}

/** Accept regular blobs only so aliases and submodule paths cannot enter a checked workspace. */
function blobIdentity(path: string, mode: string, blob: string): BlobIdentity | null {
  if (mode === '000000' && /^0+$/.test(blob)) return null;
  if (['100644', '100755'].includes(mode) && !/^0+$/.test(blob)) return { mode, blob };
  throw new Error('Cannot import an unsupported Git file mode: ' + path);
}
