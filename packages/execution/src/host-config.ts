import type { Context } from 'cordis';
import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { RuntimeImage } from '../../foundation/src/runtime-image.js';
import type { Capture } from '../../architecture/src/index.js';
import {
  bareRepositoryPath,
  canonicalProjectRemote,
  directBareRepository,
  type GitHubCredential,
  type CollaborationServices,
  type WorkCheckpointPublisher,
} from '../../collaboration/src/index.js';
import type { CodexHarness } from './codex-harness.js';
import { git } from './git.js';

export interface HostConfig {
  capture: Capture;
  common: string;
  executable: string;
  harness?: CodexHarness;
  base: string;
  fresh: boolean;
  documentationDirectories?: string[];
  contributor?: import('../../workflow/src/index.js').TaskInput['contributor'];
  storage: string;
  runtime?: RuntimeImage;
  github?: GitHubCredential;
  workCheckpoint?: WorkCheckpointPublisher;
  testStackSocket?: string;
  collaboration?: Pick<
    CollaborationServices,
    'workRepository' | 'workTracker' | 'reviewProvider'
  > & {
    records?: Context['collaborationRecords'];
  };
}

/** Refuse dirty or unverified source and executable settings before writing a lane row. */
export function preflight(
  capture: Capture,
  storage: string,
  freshCapture = false,
  admittedBase = false,
): HostConfig {
  const { project, source } = capture;
  const base = stagingBranch(project);
  if (storage === source.root || storage.startsWith(source.root + '/'))
    throw new Error('Application storage must be outside the project');
  const common = realpathSync(
    git(source.root, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
  );
  if (git(source.root, 'status', '--porcelain', '--untracked-files=normal'))
    throw new Error('Task admission requires a clean working tree');
  if (!freshCapture && git(source.root, 'rev-parse', 'HEAD') !== source.revision)
    throw new Error('The source revision changed during admission');
  const fresh =
    freshCapture ||
    admittedBase ||
    git(source.root, 'ls-remote', '--exit-code', 'origin', `refs/heads/${base}`).split('\t')[0] ===
      source.revision;
  if (!project.checks?.acceptance?.length) throw new Error('Missing captured acceptance checks');
  validateRepository(source.remote);
  if (!freshCapture) verifyNativeGuidance(capture, source.root);
  return { capture, common, executable: binding(project.bindings, common), base, fresh, storage };
}

function validateRepository(remote: string) {
  if (canonicalProjectRemote(remote) !== remote)
    throw new Error('Invalid trusted project repository');
  if (bareRepositoryPath(remote) && !directBareRepository(remote))
    throw new Error('The configured bare repository is unavailable to this execution Host');
}

function stagingBranch(project: Capture['project']) {
  const base = project.delivery?.baseBranch;
  if (
    !base ||
    !/^[\w/-]+$/.test(base) ||
    base === project.delivery?.protectedBranch ||
    base === 'main'
  )
    throw new Error('Missing or unsafe captured staging branch');
  return base;
}

/** Resolve only the configured local executable, with no PATH fallback. */
function binding(file: string | undefined, common: string) {
  if (!file || !/^\.git\/(?:[\w.-]+\/)*[\w.-]+$/.test(file) || file.split('/').includes('..'))
    throw new Error('Missing or unsafe project bindings path');
  const path = join(common, file.slice('.git/'.length));
  if (realpathSync(path) !== path) throw new Error('Project bindings must not use an alias');
  const data = parse(readFileSync(path, 'utf8'));
  const executable = data?.tools?.codex;
  if (data?.schemaVersion !== 1 || typeof executable !== 'string' || !isAbsolute(executable))
    throw new Error('Missing supported executable binding: tools.codex');
  accessSync(executable, constants.X_OK);
  return executable;
}

/** Match guidance files that native harness discovery can consume. */
export function isNativeGuidance(path: string) {
  return /(?:^|\/)(?:AGENTS(?:\.override)?\.md|\.agents\/skills\/)/.test(path);
}

/** Match target configuration that cannot override the trusted harness binding. */
export function isTargetCodexConfig(path: string) {
  return /(?:^|\/)\.codex\/config\.toml$/.test(path);
}

/** Keep native Codex discovery pinned to the approved input files during activation. */
export function verifyNativeGuidance(capture: Capture, worktree: string) {
  const listed = git(
    worktree,
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '-z',
  ).split('\0');
  if (existsSync(join(worktree, '.codex', 'config.toml')) || listed.some(isTargetCodexConfig))
    throw new Error('Target Codex configuration is outside the captured harness binding');
  const approved = new Set(capture.source.paths.filter(isNativeGuidance));
  for (const path of new Set([...listed.filter(isNativeGuidance), ...approved])) {
    const absolute = join(worktree, path);
    if (
      !approved.has(path) ||
      !lstatSync(absolute).isFile() ||
      readFileSync(absolute, 'utf8') !== capture.source.read(path)
    )
      throw new Error(`Captured project guidance differs from the native discovery view: ${path}`);
  }
}

/** Choose the default external application state directory. */
export function applicationStorage() {
  return resolve(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'arcnexus');
}
