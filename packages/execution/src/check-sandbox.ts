import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export const guestWorkspace = '/workspace';

/** Expose system binaries and staged inputs without writable source or host credentials. */
export function checkMounts(
  worktree: string,
  common: string | undefined,
  dependencies?: string,
  writable = false,
) {
  const target = common ? worktree : guestWorkspace;
  const args = [...environment, '--overlay-src', worktree, '--tmp-overlay', target];
  if (common) {
    args.push('--ro-bind', common, common);
    const bindings = join(common, 'arcnexus');
    if (existsSync(bindings)) args.push('--tmpfs', bindings);
  } else args.push(...namespacePolicy());
  if (dependencies && existsSync(dependencies))
    args.push(writable ? '--bind' : '--ro-bind', dependencies, join(target, 'node_modules'));
  return args;
}

/** Probe the normal check boundary before a container Host can claim requests. */
export function verifyCheckSandbox(storage: string) {
  const directory = mkdtempSync(join(storage, '.check-sandbox-'));
  try {
    const worktree = join(directory, 'worktree');
    const common = join(directory, 'common');
    const outside = join(directory, 'outside');
    mkdirSync(worktree);
    mkdirSync(common);
    writeFileSync(outside, '');
    execFileSync(
      '/usr/bin/bwrap',
      [
        ...checkMounts(worktree, common),
        '--chdir',
        worktree,
        '--',
        '/usr/bin/sh',
        '-ec',
        probeCheck,
        'sandbox-probe',
        outside,
        readlinkSync('/proc/self/ns/net'),
      ],
      { stdio: 'inherit' },
    );
    if (existsSync(join(worktree, 'probe'))) throw new Error('Sandbox probe modified its worktree');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const probeCheck = [
  'namespace="$(readlink /proc/self/ns/net)"',
  'test -n "$namespace"',
  'test "$namespace" != "$2"',
  'test ! -e "$1"',
  'test -x /usr/bin/unshare',
  'if /usr/bin/unshare --user /usr/bin/true 2>/dev/null; then exit 1; fi',
  'touch probe',
].join('\n');

export const checkEnvironment = Object.freeze({
  PATH: '/usr/local/bin:/usr/bin:/bin',
  HOME: '/tmp',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  PLAYWRIGHT_BROWSERS_PATH: '/usr/local/share/arcnexus/playwright',
});

export const environment = [
  '--unshare-all',
  '--unshare-user',
  '--die-with-parent',
  '--clearenv',
  '--ro-bind',
  '/usr',
  '/usr',
  '--symlink',
  'usr/lib',
  '/lib',
  '--symlink',
  'usr/lib64',
  '/lib64',
  '--symlink',
  'usr/bin',
  '/bin',
  '--proc',
  '/proc',
  '--dev',
  '/dev',
  '--tmpfs',
  '/tmp',
  ...Object.entries(checkEnvironment).flatMap(([name, value]) => ['--setenv', name, value]),
];

/** The admitted Host stacks arcnexus-check and verifies user namespace denial at startup.
 * Elsewhere require Bubblewrap to disable further user namespaces itself. */
export function namespacePolicy() {
  const current = '/proc/self/attr/current';
  try {
    if (readFileSync(current, 'utf8').trim() === 'arcnexus-host (enforce)') return [];
  } catch (error) {
    if (!['ENOENT', 'EINVAL'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
  }
  return ['--disable-userns'];
}
