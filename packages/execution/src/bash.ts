import { bindCommands, withCommands, type CommandService } from './command-channel.js';
import { stageScripts, type ProjectScript } from './project-scripts.js';
import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import { execute } from './process.js';

interface BashRuntime {
  /** A Host-exported source snapshot without Git metadata or private bindings. */
  workspace: string;
  version: string;
  executables: readonly string[];
  scripts?: readonly ProjectScript[];
  services?: ReadonlyMap<string, CommandService>;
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
  const scripts = structuredClone(runtime.scripts ?? []);
  if (scripts.length && !runtime.executables.includes('node'))
    throw new Error('Project scripts require an authorized node runtime');
  const bound = bindCommands(runtime.executables, runtime.services);
  const files = await mounts({ ...runtime, executables: bound.binaries });
  const staged = stageScripts([...scripts, ...bound.scripts]);
  const args = [...isolation, ...namespacePolicy(), ...files, ...staged.args];
  const run = (input: string) =>
    withCommands(bound.routes, signal, (mount) =>
      execute('/usr/bin/bwrap', [...args, ...mount, ...workspaceArguments(workspace)], {
        cwd: workspace,
        signal,
        input,
        descriptorInputs: staged.inputs,
        env: {},
      }),
    );
  const actual = await run('printf %s "$BASH_VERSION"');
  if (actual.status !== 0 || actual.stdout !== version)
    throw new Error('Bash version mismatch: ' + (actual.stderr || actual.stdout));
  return run;
}

function workspaceArguments(workspace: string) {
  return [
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
}

/** The admitted Host stacks arcnexus-check and verifies user namespace denial at startup.
 * Elsewhere require Bubblewrap to disable further user namespaces itself. */
function namespacePolicy() {
  const current = '/proc/self/attr/current';
  try {
    if (readFileSync(current, 'utf8').trim() === 'arcnexus-host (enforce)') return [];
  } catch (error) {
    if (!['ENOENT', 'EINVAL'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
  }
  return ['--disable-userns'];
}
