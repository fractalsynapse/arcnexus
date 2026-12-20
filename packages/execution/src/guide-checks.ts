import { landedOperations, type Capture } from '../../architecture/src/index.js';
import type { HostTask } from './index.js';
import { git, gitChangedPaths, gitSource } from './git.js';
import { approvedGuide } from './architecture-edits.js';
import { guideKind } from './record-changes.js';

/** Preserve validated activity adoption for ordinary engineering work. */
export function candidateAuthority(task: HostTask) {
  const { capture, planning, guide, contributor } = task.config;
  return !contributor && (planning || guide) ? capture : task.capture;
}

/** Resolve only the policy authorized before the reviewed tree was created. */
export function candidateChecks(task: HostTask, tree: string) {
  return (
    guideChecks(task, task.config.capture, tree) ??
    candidateAuthority(task).inspectChecks('acceptance').shell.verification
  );
}

/** Restrict both verification boundaries to exact guide deliveries from admitted commands. */
export function guideChecks(task: HostTask, authority: Capture, tree: string) {
  const { planning, guide, contributor } = task.config;
  if (!authority.project.checks?.guide || contributor || (!planning && !guide)) return;
  const { root, revision } = authority.source;
  const paths = gitChangedPaths(root, revision, tree);
  if (!paths.length) return;
  if (guide) {
    if (!approvedPaths(task, authority, tree, paths)) return;
  } else if (
    !paths.every(
      (path) =>
        guideKind(path, authority.project.knowledgeRoot) &&
        guideContent(root, tree, path) !== undefined,
    )
  )
    return;
  return landedOperations(authority, 'guide');
}

/** Distinguish approved deletions from non-record paths and mode changes. */
function guideContent(root: string, tree: string, path: string) {
  const entry = git(root, '--literal-pathspecs', 'ls-tree', tree, '--', path);
  if (!entry) return null;
  return entry.startsWith('100644 blob ') ? gitSource(root, tree, path) : undefined;
}

function approvedPaths(task: HostTask, authority: Capture, tree: string, paths: readonly string[]) {
  const { root, revision } = authority.source;
  const record =
    revision === task.config.capture.source.revision
      ? task.guide
      : approvedGuide(task, { parent: revision, tree });
  const proposal = record?.proposal;
  if (
    !proposal ||
    proposal.id !== task.config.guide ||
    proposal.implementation.length ||
    proposal.assignments?.length
  )
    return false;
  const expected = new Map(proposal.files.map((file) => [file.path, file.content]));
  return (
    paths.length === expected.size &&
    paths.every(
      (path) => expected.has(path) && expected.get(path) === guideContent(root, tree, path),
    )
  );
}
