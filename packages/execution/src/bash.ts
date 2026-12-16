import { validateScriptGrants } from '../../shell/src/index.js';
import type { ProjectSource } from '../../architecture/src/index.js';
import { guestWorkspace, namespacePolicy } from './check-sandbox.js';
import { bindCommands, commandChannel, type CommandService } from './command-channel.js';
import { stageScripts, type ProjectScript } from './project-scripts.js';
import { accessSync, constants, existsSync } from 'node:fs';
import { execute } from './process.js';

interface BashRuntime {
  source?: ProjectSource;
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
  const bound = bindCommands(runtime.executables, commandServices(runtime));
  validateScriptGrants(
    scripts.map(({ name }) => name),
    runtime.executables,
    bound.binaries,
  );
  const files = await mounts({ ...runtime, executables: bound.binaries });
  const staged = stageScripts(scripts, bound.clients);
  const args = [...isolation, ...namespacePolicy(), ...files, ...staged.args];
  const run = (input: string) =>
    execute('/usr/bin/bwrap', [...args, ...workspaceArguments(workspace)], {
      channel: commandChannel(bound.routes, signal),
      cwd: workspace,
      signal,
      input,
      descriptorInputs: staged.inputs,
      env: {},
    });
  const actual = await run('printf %s "$BASH_VERSION"');
  if (actual.status !== 0 || actual.stdout !== version)
    throw new Error('Bash version mismatch: ' + (actual.stderr || actual.stdout));
  return run;
}

function workspaceArguments(workspace: string) {
  return [
    '--ro-bind',
    workspace,
    guestWorkspace,
    '--chdir',
    guestWorkspace,
    '--remount-ro',
    '/',
    '/usr/bin/bash',
    '--noprofile',
    '--norc',
    '-s',
  ];
}

/** Git history stays pinned to the capture. No Git executable or repository enters Bash. */
function commandServices(runtime: BashRuntime) {
  const services = new Map(runtime.services);
  if (runtime.executables.includes('git log')) {
    const log = runtime.source?.log;
    if (!log || services.has('git log'))
      throw new Error('Unavailable or conflicting captured Git history');
    services.set('git log', async (args) => ({
      status: 0,
      stdout: await log(args, runtime.signal),
      stderr: '',
    }));
  }
  return services;
}
