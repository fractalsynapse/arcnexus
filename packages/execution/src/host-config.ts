import type { Context } from 'cordis';
import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { RuntimeImage } from '../../foundation/src/runtime-image.js';
import {
  isNativeGuidance,
  isTargetCodexConfig,
  type Capture,
} from '../../architecture/src/index.js';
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
import type { ComposeRunner } from './development-compose.js';

export interface HostConfig {
  localExploration?: {
    isolatedAttempt?: import('../../foundation/src/runtime-image.js').IsolatedAttempt;
    remote: string;
    directory: string;
    storage: string;
  };
  postgresql?: import('./postgresql.js').PostgreSQLBinding;
  capture: Capture;
  planning?: import('../../workflow/src/index.js').TaskInput['planning'];
  guide?: string;
  common: string;
  executable: string;
  harness?: CodexHarness;
  projectTools?: import('./project-turns.js').TaskActivation;
  base: string;
  fresh: boolean;
  focusedRecommendation?: boolean;
  documentationDirectories?: string[];
  stagingRecovery?: import('../../coordination/src/index.js').StagingRecovery;
  contributor?: import('../../workflow/src/index.js').TaskInput['contributor'];
  storage: string;
  runtime?: RuntimeImage;
  github?: GitHubCredential;
  workCheckpoint?: WorkCheckpointPublisher;
  testStackSocket?: string;
  composeRunner?: ComposeRunner;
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
  const common = verifiedCheckout(source, storage, freshCapture);
  const fresh =
    freshCapture ||
    admittedBase ||
    git(source.root, 'ls-remote', '--exit-code', 'origin', `refs/heads/${base}`).split('\t')[0] ===
      source.revision;
  if (!project.checks?.acceptance?.length) throw new Error('Missing captured acceptance checks');
  validateRepository(source.remote);
  if (!freshCapture) verifyNativeGuidance(capture, source.root);
  return {
    localExploration: exploration(source, storage),
    capture,
    common,
    executable: binding(project.bindings, common),
    base,
    fresh,
    storage,
  };
}

/** Resolve the clean Git checkout before granting a task its storage. */
function verifiedCheckout(source: Capture['source'], storage: string, freshCapture: boolean) {
  if (storage === source.root || storage.startsWith(source.root + '/'))
    throw new Error('Application storage must be outside the project');
  const common = realpathSync(
    git(source.root, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
  );
  if (git(source.root, 'status', '--porcelain', '--untracked-files=normal'))
    throw new Error('Task admission requires a clean working tree');
  if (!freshCapture && git(source.root, 'rev-parse', 'HEAD') !== source.revision)
    throw new Error('The source revision changed during admission');
  return common;
}

/** Read only the launcher-supplied isolated assignment. */
function exploration(source: Capture['source'], storage: string) {
  const file = process.env.ARC_HOST_ASSIGNMENT_FILE;
  const assigned =
    file && process.env.ARC_ISOLATED_REVIEW === '1'
      ? (JSON.parse(readFileSync(file, 'utf8')) as HostConfig['localExploration'] & {
          localExploration?: boolean;
        })
      : undefined;
  const localExploration =
    assigned?.localExploration === true
      ? {
          remote: assigned.remote,
          directory: assigned.directory,
          storage: assigned.storage,
          ...(assigned.isolatedAttempt && { isolatedAttempt: assigned.isolatedAttempt }),
        }
      : undefined;
  if (localExploration) assertLocalIsolation(localExploration, source, storage);
  return localExploration;
}

/** Require both a trusted disposable assignment and its actual fetch and push destinations. */
export function assertLocalIsolation(
  binding: NonNullable<HostConfig['localExploration']>,
  source: Capture['source'],
  storage: string,
) {
  const { remote, directory } = binding;
  if (
    source.remote !== remote ||
    source.root !== directory ||
    binding.storage !== storage ||
    realpathSync(directory) !== directory ||
    realpathSync(storage) !== storage ||
    !directBareRepository(remote) ||
    git(directory, 'remote', 'get-url', '--all', 'origin') !== remote ||
    git(directory, 'remote', 'get-url', '--push', '--all', 'origin') !== remote
  )
    throw new Error('Local exploration isolation changed');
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
