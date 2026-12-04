import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { formatContents } from './check.js';
import { CheckDependencies } from './dependencies.js';
import { checkedInput, type CheckedEdit } from './edits.js';
import type { HostTask } from './index.js';

/** Find the installed project formatter and reject aliases outside the resolved checkout. */
export function formatterPreview(root: string) {
  const entry = join(root, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
  if (!existsSync(entry) || realpathSync(entry) !== entry || !lstatSync(entry).isFile())
    return undefined;
  return { entry, root: dirname(dirname(entry)) };
}

/** A pinned candidate can use the same offline dependency preparation as its checks. */
export function formatterAvailable(task: HostTask) {
  return Boolean(task.formatPreview) || pinnedDependencies(task);
}

function pinnedDependencies(task: HostTask) {
  return Boolean(task.worktree && existsSync(join(task.worktree, 'package-lock.json')));
}

export interface TransformEdit {
  path: string;
  expected: string;
  transform: { format: boolean; replace?: { before: string; after: string } };
}

export type ProposedEdit = CheckedEdit | TransformEdit;

/** Resolve compact edits to exact replacement bytes before any task file changes. */
export async function materializeEdits(
  task: HostTask,
  owner: string,
  proposals: readonly ProposedEdit[],
  signal: AbortSignal,
): Promise<CheckedEdit[]> {
  const edits: CheckedEdit[] = [];
  for (const edit of proposals) {
    signal.throwIfAborted();
    edits.push('transform' in edit ? await materialize(task, owner, edit, signal) : edit);
  }
  return edits;
}

/** Verify ownership and the pre-edit hash before transforming existing source. */
async function materialize(
  task: HostTask,
  owner: string,
  edit: TransformEdit,
  signal: AbortSignal,
) {
  const worktree = task.worktree;
  if (!worktree) throw new Error('Checked transforms require a prepared worktree');
  const { path, expected, transform } = edit;
  const input = checkedInput(worktree, task.capture, owner, edit);
  const updated = transform.replace ? replaceOnce(input, transform.replace, path) : input;
  if (!transform.format) return { path, expected, content: updated };
  const root = await formatterRoot(task, signal);
  const log = task.artifact('format.log');
  const content = await formatContents(
    root,
    worktree,
    task.config.common,
    path,
    updated,
    log,
    signal,
  );
  return { path, expected, content };
}

/** Use lockfile-exact prepared modules without writing into the captured checkout. */
async function formatterRoot(task: HostTask, signal: AbortSignal) {
  if (!pinnedDependencies(task)) {
    if (task.formatPreview) return task.capture.source.root;
    throw new Error('Installed project formatter unavailable');
  }
  const dependencies = new CheckDependencies(task);
  const result = await dependencies.prepare(signal);
  if (result)
    throw new Error(
      `Formatter dependency preparation exited ${result.status}; evidence: ${result.log}`,
    );
  const root = dirname(dependencies.directory);
  if (!formatterPreview(root)) throw new Error('Installed project formatter unavailable');
  return root;
}

/** Replace a literal only if it uniquely identifies the original range. */
function replaceOnce(
  input: string,
  { before, after }: NonNullable<TransformEdit['transform']['replace']>,
  path: string,
) {
  const first = input.indexOf(before);
  if (first < 0 || first !== input.lastIndexOf(before))
    throw new Error(`Exact replacement must match once: ${path}`);
  return input.slice(0, first) + after + input.slice(first + before.length);
}
