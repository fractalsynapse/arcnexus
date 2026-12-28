import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileDigest } from '../../../packages/foundation/src/index.js';
import { regularPath } from './host-workspace.js';
import type { TestStackPredecessor } from './test-stack-compose.js';

const run = promisify(execFile);
const target = '/arc/predecessor';
const variable = 'ARC_TEST_PREDECESSOR';

export interface VerifiedPredecessor {
  service: string;
  directory: string;
  provenance: {
    revision: string;
    sha256: string;
    lockSha256: string;
    entry: string;
  };
}

/** Materialize only approved bytes and publish a complete build atomically for this receipt. */
export async function verifyPredecessor(
  root: string,
  checkout: string,
  approval: TestStackPredecessor,
  signal: AbortSignal,
): Promise<VerifiedPredecessor> {
  const { service, revision, sha256, lockSha256, entry } = approval;
  const directory = join(root, 'predecessor-' + sha256);
  if (!existsSync(directory)) {
    await verifyLock(checkout, approval, signal);
    await unpackPredecessor(root, directory, approval, signal);
  }
  return {
    service,
    directory,
    provenance: { revision, sha256, lockSha256, entry: posix.join(target, entry) },
  };
}

/** Compare with the dependency lock recorded in the captured Git tree. */
async function verifyLock(checkout: string, approval: TestStackPredecessor, signal: AbortSignal) {
  const { revision, lockfile, lockSha256 } = approval;
  const lock = await run('/usr/bin/git', ['show', revision + ':' + lockfile], {
    cwd: checkout,
    encoding: 'buffer',
    maxBuffer: Infinity,
    signal,
  });
  if (createHash('sha256').update(lock.stdout).digest('hex') !== lockSha256)
    throw new Error('Predecessor dependency lock differs from the captured revision');
}

/** Check the private archive copy before letting its extracted build enter the Compose manifest. */
async function unpackPredecessor(
  root: string,
  directory: string,
  approval: TestStackPredecessor,
  signal: AbortSignal,
) {
  const pending = mkdtempSync(join(root, 'predecessor-copy-'));
  const archive = join(pending, 'build.tar');
  const build = join(pending, 'build');
  try {
    regularPath(approval.archive, false);
    copyFileSync(approval.archive, archive);
    if ((await fileDigest(archive)) !== approval.sha256)
      throw new Error('Predecessor build archive differs from its approved SHA-256');
    mkdirSync(build, { mode: 0o755 });
    await run('/usr/bin/tar', ['-xf', archive, '-C', build, '--no-same-owner'], { signal });
    regularPath(join(build, approval.entry), false);
    const lock = join(build, approval.lockfile);
    regularPath(lock, false);
    if ((await fileDigest(lock)) !== approval.lockSha256)
      throw new Error('Predecessor build contains a different dependency lock');
    // Only the disposable subtree crosses the read-only bind. Do not follow archived symlinks.
    await run('/usr/bin/chmod', ['-R', 'a-s,go-w,a+rX', build], { signal });
    renameSync(build, directory);
  } finally {
    rmSync(pending, { recursive: true, force: true });
  }
}

/** Expose the selected input without accepting candidate-provided paths or metadata. */
export function predecessorMount<T extends { target: string }>(
  input: VerifiedPredecessor,
  settings: { volumes?: T[]; environment?: Record<string, string> },
) {
  if (
    settings.volumes?.some(
      (volume) =>
        volume.target === target ||
        volume.target.startsWith(target + '/') ||
        target.startsWith(volume.target + '/'),
    )
  )
    throw new Error('Compose volume conflicts with the admitted predecessor mount');
  return {
    volumes: [
      ...(settings.volumes ?? []),
      {
        type: 'bind',
        source: input.directory,
        target,
        read_only: true,
        bind: { create_host_path: false },
      },
    ],
    environment: { ...settings.environment, [variable]: JSON.stringify(input.provenance) },
  };
}
