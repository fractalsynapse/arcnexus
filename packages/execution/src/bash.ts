import { accessSync, constants, existsSync } from 'node:fs';
import { execute } from './process.js';

interface BashRuntime {
  /** A Host-exported source snapshot without Git metadata or private bindings. */
  workspace: string;
  version: string;
  executables: readonly string[];
  signal: AbortSignal;
}

/** Mount only the approved image binaries and the libraries they require. */
async function mounts({ executables, signal }: BashRuntime) {
  const files = new Set<string>();
  for (const name of new Set(['bash', ...executables])) {
    if (!/^[a-zA-Z0-9_][\w.+-]*$/.test(name)) throw new Error('Invalid executable: ' + name);
    const path = '/usr/bin/' + name;
    accessSync(path, constants.X_OK);
    files.add(path);
    const result = await execute('/usr/bin/ldd', [path], {
      cwd: '/',
      signal,
      env: { PATH: '/usr/bin', LC_ALL: 'C' },
    });
    if (result.status !== 0 || result.stdout.includes('not found'))
      throw new Error('Unavailable dependencies for ' + name);
    for (const [, lib] of result.stdout.matchAll(/(?:=> |^\s*)(\/\S+)\s+\(/gm)) {
      if (!lib || !/^\/(usr\/)?lib(64)?\//.test(lib)) throw new Error('Untrusted runtime library');
      files.add(lib);
    }
  }
  return [...files].flatMap((file) => ['--ro-bind', file, file]);
}

const isolation = [
  '--unshare-all',
  '--unshare-user',
  '--disable-userns',
  '--die-with-parent',
  '--new-session',
  '--clearenv',
  '--setenv',
  'PATH',
  '/usr/bin',
  '--setenv',
  'HOME',
  '/tmp',
  '--tmpfs',
  '/tmp',
  '--dev',
  '/dev',
];

/** Admit a disposable native runtime before returning an executor scoped to this activation. */
export async function confinedBash(runtime: BashRuntime) {
  const { workspace, version, signal } = runtime;
  if (existsSync(workspace + '/.git')) throw new Error('Bash requires an exported source snapshot');
  const args = [
    ...isolation,
    ...(await mounts(runtime)),
    '--ro-bind',
    workspace,
    '/workspace',
    '--chdir',
    '/workspace',
    '--remount-ro',
    '/',
    '/usr/bin/bash',
    '--noprofile',
    '--norc',
    '-s',
  ];
  const run = (input: string) =>
    execute('/usr/bin/bwrap', args, { cwd: workspace, signal, input, env: {} });
  const actual = await run('printf %s "$BASH_VERSION"');
  if (actual.status !== 0 || actual.stdout !== version)
    throw new Error('Bash version mismatch: ' + (actual.stderr || actual.stdout));
  return run;
}
