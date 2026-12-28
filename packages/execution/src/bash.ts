import { resultMount } from './result-evidence.js';
import { readGitDiff } from '../../foundation/src/index.js';
import { validateScriptGrants } from '../../shell/src/index.js';
import type { ProjectSource } from '../../architecture/src/index.js';
import { guestWorkspace, namespacePolicy } from './check-sandbox.js';
import { bindCommands, commandChannel, type CommandService } from './command-channel.js';
import { stageScripts, type ProjectScript } from './project-scripts.js';
import { accessSync, constants, existsSync } from 'node:fs';
import { execute } from './process.js';
import { shellSignal } from './mcp.js';

interface BashRuntime {
  results?: string;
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
async function mounts({ executables, signal }: Pick<BashRuntime, 'executables' | 'signal'>) {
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

export const isolation = [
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
  '--setenv',
  'TMPDIR',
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
  args.push(...workspaceArguments(workspace, runtime.results));
  const run = (input: string) => {
    const lifetime = shellSignal(signal);
    return execute('/usr/bin/bwrap', [...args, '/usr/bin/bash', '--noprofile', '--norc', '-s'], {
      channel: commandChannel(bound.routes, lifetime),
      retainInterruption: true,
      cwd: workspace,
      signal: lifetime,
      input,
      descriptorInputs: staged.inputs,
      env: {},
    });
  };
  await validateRuntime(run, version, staged.probes);
  return run;
}

/** Check the captured bytes with the guest interpreter without invoking any script body. */
async function validateRuntime(
  run: (input: string) => ReturnType<typeof execute>,
  version: string,
  probes: ReadonlyMap<string, string>,
) {
  const actual = await run('printf %s "$BASH_VERSION"');
  if (actual.status !== 0 || actual.stdout !== version)
    throw new Error('Bash version mismatch: ' + (actual.stderr || actual.stdout));
  for (const [name, probe] of probes) {
    const result = await run(probe);
    if (result.status !== 0)
      throw new Error('Unavailable project script: ' + name + ' ' + result.stderr);
  }
}

export function workspaceArguments(workspace: string, results?: string) {
  const evidence = results ? ['--ro-bind', results, resultMount] : [];
  return [
    ...evidence,
    '--ro-bind',
    workspace,
    guestWorkspace,
    '--chdir',
    guestWorkspace,
    '--remount-ro',
    '/',
  ];
}

/** Verification gets the captured program and Node only, with no workflow channel. */
export async function scriptInvocation(
  workspace: string,
  signal: AbortSignal,
  script: ProjectScript,
  args: string[],
) {
  const files = await mounts({ executables: ['node'], signal });
  const staged = stageScripts([script], []);
  const invocation = [
    ...isolation,
    ...namespacePolicy(),
    ...files,
    ...staged.args,
    ...workspaceArguments(workspace),
    '/usr/bin/' + script.name,
    ...args,
  ];
  return { invocation, inputs: staged.inputs };
}

/** Keep the repository outside Bash and pin each Git read to the authority revision. */
function commandServices(runtime: BashRuntime) {
  const services = new Map(runtime.services);
  const { source, workspace, signal } = runtime;
  function bind(command: string, label: string, read?: (args: string[]) => Promise<string>) {
    if (!runtime.executables.includes(command)) return;
    if (!read || services.has(command))
      throw new Error('Unavailable or conflicting captured Git ' + label);
    services.set(command, async (args) => ({ status: 0, stdout: await read(args), stderr: '' }));
  }
  const log = source?.log;
  bind('git log', 'history', log && ((args) => log(args, signal)));
  bind('git diff', 'diff', source?.files && ((args) => diff(source, workspace, args, signal)));
  return services;
}

/** The submitted text can select output format and literal tracked paths only. */
async function diff(source: ProjectSource, workspace: string, args: string[], signal: AbortSignal) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0]!))
    return 'git diff [--stat | --name-only | --patch] [-- <tracked file> ...] against the captured revision\n';
  const format = args[0] === '--' || !args.length ? '--patch' : args.shift();
  if (format !== '--stat' && format !== '--name-only' && format !== '--patch')
    throw new Error('Unavailable git diff arguments');
  const [separator, ...paths] = args;
  if (
    (separator !== undefined && separator !== '--') ||
    paths.some((p) => !source.files?.includes(p))
  )
    throw new Error('Unavailable git diff arguments or untracked path');
  return readGitDiff(source.root, source.revision, workspace, format, paths, signal);
}
