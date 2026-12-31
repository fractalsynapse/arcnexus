import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { z } from 'zod';
import type { ConfiguredHost, HostAssignment, stagedHostSchema } from './host-assignment.js';
import {
  boundBranchHead,
  githubAppReadToken,
  managedRepository,
} from '../../../packages/collaboration/src/index.js';
import { readSecret } from '../../../packages/foundation/src/secret-file.js';

/** Reject aliases in paths mounted into a trusted Host. */
export function regularPath(path: string, directory: boolean) {
  const stat = lstatSync(path);
  if (
    realpathSync(path) !== path ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
  )
    throw new Error('Hosted path must be a direct local ' + (directory ? 'directory' : 'file'));
  return stat;
}

function git(cwd: string, ...args: string[]) {
  return execFileSync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: Infinity,
    env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, GIT_CONFIG_NOSYSTEM: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Copy verified committed bytes to a dedicated, replaceable Host checkout. */
export function provisionHostCheckout(
  config: HostAssignment,
  verifyDirectory: (path: string) => void,
) {
  if (!config.source) return;
  if (existsSync(config.checkout)) {
    verifyDirectory(config.checkout);
    if (
      git(config.checkout, 'config', '--get', 'remote.origin.url') === config.remote &&
      git(config.checkout, 'rev-parse', 'HEAD') === config.revision
    )
      return;
    rmSync(config.checkout, { recursive: true, force: true });
  }
  verifyDirectory(config.source);
  if (git(config.source, 'config', '--get', 'remote.origin.url') !== config.remote)
    throw new Error('Host checkout source differs from its captured repository');
  const parent = dirname(config.checkout);
  verifyDirectory(parent);
  const scratch = mkdtempSync(join(parent, '.arc-checkout-'));
  try {
    const target = join(scratch, 'checkout');
    git(scratch, 'clone', '--no-hardlinks', '--no-checkout', '--', config.source, target);
    git(target, 'remote', 'set-url', 'origin', config.remote);
    git(target, 'checkout', '--detach', config.revision);
    renameSync(target, config.checkout);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Accept only an exact commit on the locally approved upstream staging branch. */
export async function stagedHost(
  config: z.output<typeof stagedHostSchema>,
  revision: string,
): Promise<Extract<ConfiguredHost, { revision: string }>> {
  const { stagingBranch, ...binding } = config;
  const { remote, github, source } = binding;
  if (github && regularPath(github.privateKeyFile, false).mode & 0o077)
    throw new Error('Hosted GitHub App credential must be private');
  const token =
    github &&
    (await githubAppReadToken(remote, {
      appId: github.appId,
      privateKey: readSecret(github.privateKeyFile),
    }));
  const upstream = { directory: source, remote, token };
  const head = await boundBranchHead(upstream, stagingBranch);
  if (!head) throw new Error('The approved staging branch is unavailable');
  await managedRepository({ ...upstream, revision: head });
  if (head !== revision && git(source, 'merge-base', revision, head) !== revision)
    throw new Error('The requested revision is outside the approved staging branch');
  return { ...binding, revision, checkout: binding.checkout + '-' + revision };
}
