import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { team } from '../../team/src/index.js';
import type { Capture } from '../../architecture/src/index.js';
import { isNativeGuidance, isTargetCodexConfig } from './host-config.js';

export interface CheckedEdit {
  path: string;
  expected: string | null;
  content: string | null;
}

export interface ObservedEdit {
  path: string;
  before: string | null;
  after: string | null;
}

/** An edit outside a uniquely captured owner's scope has no source effects. */
export class CheckedEditOwnershipRefusal extends Error {
  /** Keep the refused path and captured owners available to the requesting actor. */
  constructor(
    readonly path: string,
    readonly owners: readonly string[],
  ) {
    super(`Checked edit refused for ${path}; captured owners: ${owners.join(', ') || 'none'}`);
  }
}

/** Report a changed edit input only after its path passes captured ownership checks. */
export class StaleCheckedEdit extends Error {
  /** Provide the observed digest so a steward can repair the rejected request. */
  constructor(path: string, actual: string | null) {
    super(`Stale checked edit: ${path}; current sha256 is ${actual ?? 'null (file absent)'}`);
  }
}

/** Authorize every proposed edit against captured ownership and its observed bytes before writing. */
export function applyEdits(
  root: string,
  capture: Capture,
  owner: string,
  edits: readonly CheckedEdit[],
  beforeWrite?: (edits: readonly ObservedEdit[]) => void,
) {
  const paths = new Set<string>();
  const validated = edits.map((edit) => {
    const path = authorize(root, capture, owner, edit.path);
    if (paths.has(path)) throw new Error(`Duplicate checked edit: ${edit.path}`);
    paths.add(path);
    const before = validateInput(path, edit);
    return { path, edit, before };
  });
  const observed = validated.map(({ edit, before }) => ({
    path: edit.path,
    before,
    after: edit.content === null ? null : digest(edit.content),
  }));
  beforeWrite?.(observed);
  for (const { path, edit } of validated) replace(path, edit.content);
  return observed;
}

/** Read an existing owned file only after verifying the checked edit's original digest. */
export function checkedInput(
  root: string,
  capture: Capture,
  owner: string,
  edit: Pick<CheckedEdit, 'path' | 'expected'>,
) {
  const bytes = safeRead(authorize(root, capture, owner, edit.path));
  const current = bytes === undefined ? null : digest(bytes);
  if (!bytes || current !== edit.expected) throw new StaleCheckedEdit(edit.path, current);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

/** Enforce unique ownership and reject lock changes and file aliases. */
function authorize(root: string, capture: Capture, owner: string, path: string) {
  pathSegments(path);
  if (
    capture.project.contractRegistry === path ||
    capture.contracts.some((entry) => entry.stage === 'locked' && entry.file === path)
  )
    throw new Error(`Locked contract or registry: ${path}`);
  if (requiresArchitectureApproval(capture, path))
    throw new Error(`Captured architecture requires an exact human-approved proposal: ${path}`);
  const found = team.ownerFor(Object.values(capture.components), path);
  if (found.kind !== 'owned' || found.owner.id !== owner) {
    const owners = found.kind === 'collision' ? found.owners : found.owner ? [found.owner] : [];
    throw new CheckedEditOwnershipRefusal(
      path,
      owners.map(({ id }) => id),
    );
  }
  return checkedPath(root, path);
}

/** Classify the same protected paths for checked writes and architecture adoption. */
export function requiresArchitectureApproval(capture: Capture, path: string) {
  return (
    path.startsWith('.arc/architecture/') ||
    isNativeGuidance(path) ||
    isTargetCodexConfig(path) ||
    path === capture.project.contractRegistry ||
    path === capture.project.planTemplate ||
    capture.contracts.some((entry) => entry.file === path) ||
    Object.values(capture.standards ?? {}).some((entry) => entry.document === path)
  );
}

/** Resolve one safe repository path without exposing ownership delegation to model tools. */
function checkedPath(root: string, path: string) {
  const segments = pathSegments(path);
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    const info = stat(current);
    if (info?.isSymbolicLink() || (info?.isFile() && info.nlink !== 1))
      throw new Error(`Unsafe checked edit alias: ${path}`);
  }
  return current;
}

/** Parse a repository-relative path while rejecting Git metadata and traversal. */
export function pathSegments(path: string) {
  const segments = path.split('/');
  if (
    segments.some(
      (part) =>
        !part ||
        part === '..' ||
        part === '.' ||
        part === '.git' ||
        part.includes('\\') ||
        part.includes('\0'),
    )
  )
    throw new Error(`Unsafe checked edit path: ${path}`);
  return segments;
}

/** Return an absent path separately from unreadable storage. */
function stat(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Refuse devices, directories and aliases as file content sources. */
function safeRead(path: string) {
  const info = stat(path);
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1)
    throw new Error(`Not a regular checked edit file: ${path}`);
  return readFileSync(path);
}

/** Identify the actual contents of a checked path before retaining it in a checkpoint. */
export function editFingerprint(root: string, capture: Capture, owner: string, path: string) {
  const bytes = safeRead(authorize(root, capture, owner, path));
  return bytes === undefined ? null : digest(bytes);
}

/** Replace one file atomically beside its previous version. */
function replace(path: string, content: string | null) {
  if (content === null) {
    rmSync(path, { force: true });
    return;
  }
  const mode = stat(path)?.mode ?? 0o644;
  mkdirSync(dirname(path), { recursive: true });
  const temp = join(dirname(path), `.arcnexus-${randomUUID()}`);
  try {
    writeFileSync(temp, content, { mode, flag: 'wx' });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Compute the identity of checked file bytes. */
export function digest(bytes: string | Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Read actual safe file bytes for a host-verified protected proposal and its checkpoint. */
export function protectedFingerprint(root: string, path: string) {
  const bytes = safeRead(checkedPath(root, path));
  return bytes === undefined ? null : digest(bytes);
}

/** Apply a single host-authorized proposal file with the same alias, preimage and atomic-write rules. */
export function replaceProtected(root: string, edit: CheckedEdit, beforeWrite: () => void) {
  const path = checkedPath(root, edit.path);
  validateInput(path, edit);
  beforeWrite();
  replace(path, edit.content);
}

/** Validate a replacement once against its actual preimage before either write path can mutate source. */
function validateInput(path: string, edit: CheckedEdit) {
  const previous = safeRead(path);
  const before = previous === undefined ? null : digest(previous);
  if (before !== edit.expected) throw new StaleCheckedEdit(edit.path, before);
  if (typeof edit.content !== 'string' && edit.content !== null)
    throw new Error(`Invalid replacement content: ${edit.path}`);
  return before;
}
