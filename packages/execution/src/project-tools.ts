import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { git } from './git.js';
import { writeSnapshot, stackCommands } from './test-stack.js';
import { commandChecks, admitChecks } from './command-checks.js';
import type { CommandService } from './command-channel.js';
import type { Client } from 'pg';
import type { ProjectScript } from './project-scripts.js';
import { confinedBash } from './bash.js';
import type { Context } from 'cordis';
import type { DataScope, Relation } from '../../data/src/index.js';
import { parserSchema, type ParserAdapter } from '../../foundation/src/index.js';
import type {
  ActivityAuthority,
  ActivitySelection,
  resolveCapabilities,
} from '../../architecture/src/index.js';
import { LocalMcp, type McpObservation } from './mcp.js';

type Observe = (name: string, error?: string, event?: McpObservation) => void;
type Grants = ReturnType<typeof resolveCapabilities>;

interface Runtime {
  scope: DataScope;
  relations: readonly Relation[];
  bash: ParserAdapter;
  sql: ParserAdapter;
}

const tools = [
  {
    name: 'shell',
    handler: 'shell',
    description: 'Index commands or run authorized Bash.',
    inputSchema: parserSchema,
  },
  {
    name: 'data',
    handler: 'data',
    description: 'Index relations or query them with read-only SQL.',
    inputSchema: parserSchema,
  },
] as const;

/** Bind trusted executors and the authenticated scope before exposing either parser to a model. */
export async function projectTools(
  context: Context,
  grants: Grants,
  runtime: Runtime,
  observe: Observe,
) {
  const relations = grants.resources.map((name) => {
    const relation = runtime.relations.find((entry) => entry.name === name);
    if (!relation) throw new Error('Unavailable relation: ' + name);
    return relation;
  });
  const endpoints = {
    shell: context.shell.bind(grants.shell, runtime.bash),
    data: await context.data.analytics(runtime.scope, relations, runtime.sql),
  };
  return serve(endpoints, observe);
}

function serve(
  endpoints: Record<'shell' | 'data', (args: unknown) => Promise<unknown>>,
  observe: Observe,
  validate?: () => Promise<void>,
) {
  const host = new LocalMcp(
    tools,
    async (tool, args) => {
      await validate?.();
      return endpoints[tool.handler](args);
    },
    observe,
  );
  return {
    start: (directory?: string, path?: string) => host.start(directory, path),
    close: () => host.close(),
  };
}

interface NativeRuntime {
  services?: ReadonlyMap<string, CommandService>;
  stack?: Parameters<typeof stackCommands>[2];
  checks?: Omit<Parameters<typeof commandChecks>[1], 'signal' | 'workspace' | 'stack'>;
  workspace: string;
  signal: AbortSignal;
  scope: DataScope;
  openAnalyst?: (
    project: string,
    resources: readonly string[],
    execution?: string,
  ) => Promise<{ client: Client; close(): Promise<void> }>;
}

type Selection = ActivitySelection & { authority: ActivityAuthority };
type Binding = Omit<NativeRuntime, 'workspace'> & { validate?: () => Promise<void> };
type ClaimedRuntime = Binding & { worktree: string; validate: () => Promise<void> };

async function prepareBash(
  { authority, component, activity }: Selection,
  runtime: NativeRuntime & Pick<Binding, 'validate'>,
) {
  const { grants, scripts } = authority.inspect(component, activity);
  const services = await activityServices(grants, runtime, scripts);
  const clients = scripts.filter(({ name }) => services.has(name));
  const commands = clients.map(({ name }) => name);
  return confinedBash({
    workspace: runtime.workspace,
    signal: runtime.signal,
    version: grants.bash,
    source: authority.source,
    executables: [...grants.shell.commands, ...commands],
    services: runtime.validate ? authorizedServices(services, runtime.validate) : services,
    scripts: scripts.filter(({ name }) => !services.has(name)),
  });
}

/** Admit an exported workspace and a dedicated login before opening a project MCP listener. */
export async function nativeProjectTools(
  context: Context,
  selection: Selection,
  runtime: NativeRuntime,
  observe: Observe,
) {
  const bash = await prepareBash(selection, runtime);
  return endpoint(context, selection, runtime, bash, observe);
}

function assertRepository(worktree: string, root: string) {
  const repository = (root: string) =>
    realpathSync(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
  if (
    repository(worktree) !== repository(root) ||
    git(worktree, 'rev-parse', '--show-toplevel') !== worktree
  )
    throw new Error('Workspace differs from assigned repository');
}

/** A claimed activity can see only a fresh export of its assigned repository. */
export async function claimedProjectTools(
  context: Context,
  selection: Selection,
  runtime: ClaimedRuntime,
  observe: Observe,
) {
  const { worktree } = runtime;
  assertRepository(worktree, selection.authority.source.root);
  const run = async (input?: string) => {
    runtime.signal.throwIfAborted();
    const workspace = mkdtempSync(join(tmpdir(), 'arc-shell-'));
    try {
      const { digest } = writeSnapshot(worktree, workspace);
      const checks = snapshotChecks(runtime, digest, selection.authority);
      const stack = snapshotStack(runtime, digest);
      const bash = await prepareBash(selection, { ...runtime, workspace, checks, stack });
      await runtime.validate();
      if (input !== undefined) return await bash(input);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  };
  await run();
  return endpoint(context, selection, runtime, run, observe);
}

function snapshotStack({ stack, worktree }: ClaimedRuntime, expectedSource: string) {
  if (!stack) return;
  if (stack.worktree !== worktree) throw new Error('Compose worktree differs from Shell workspace');
  return {
    worktree: stack.worktree,
    config: stack.config,
    expectedSource,
    artifact: stack.artifact.bind(stack),
    note: stack.note.bind(stack),
  };
}

function snapshotChecks(runtime: ClaimedRuntime, source: string, authority: ActivityAuthority) {
  const checks = runtime.checks;
  if (!checks) return;
  return {
    ...checks,
    repository: { worktree: runtime.worktree, authority },
    inputs: (command: string) => ({
      ...checks.inputs(command),
      source,
      authority: authority.source.revision,
    }),
  };
}

function authorizedServices(
  input: ReadonlyMap<string, CommandService>,
  validate: () => Promise<void>,
) {
  const services = new Map<string, CommandService>();
  for (const [name, service] of input) {
    services.set(name, async (args) => {
      await validate();
      return service(args);
    });
  }
  return services;
}

async function endpoint(
  context: Context,
  { authority, component, activity }: Selection,
  runtime: Binding,
  bash: ParserAdapter,
  observe: Observe,
) {
  const { grants } = authority.inspect(component, activity);
  const scope = Object.freeze({ ...runtime.scope });
  const shell = context.shell.bind(grants.shell, bash);
  const lease = await acquire(scope, grants.resources, runtime.openAnalyst);
  try {
    const data = lease
      ? await context.data.postgres(scope, lease.client, grants.resources)
      : context.data.emptyAnalytics();
    runtime.signal.throwIfAborted();
    return new ActivityEndpoint(
      serve({ shell, data }, observe, runtime.validate),
      runtime.signal,
      lease,
    );
  } catch (error) {
    await lease?.close();
    throw error;
  }
}

async function acquire(
  scope: DataScope,
  resources: readonly string[],
  open: NativeRuntime['openAnalyst'],
) {
  if (!resources.length) return;
  if (!open) throw new Error('Missing analytical login provider');
  return open(scope.project, resources, scope.execution);
}

/** A service cannot replace the Host check runner or grant checks outside the captured activity. */
async function activityServices(
  grants: Grants,
  runtime: NativeRuntime,
  scripts: readonly ProjectScript[],
) {
  const { checks, signal, workspace, stack } = runtime;
  const services = new Map(runtime.services);
  for (const { name } of scripts)
    if (services.has(name)) throw new Error('Conflicting script service: ' + name);
  for (const name of services.keys())
    if (name.split(/\s+/)[0] === 'arc-stack')
      throw new Error('Conflicting Compose service: ' + name);
  for (const [name, service] of stackCommands(grants.shell, signal, stack))
    services.set(name, service);
  if (!grants.shell.verification.length && !grants.shell.optionalChecks?.length) return services;
  if (!checks) throw new Error('Missing Host verification context');
  const context = { ...checks, signal, workspace, stack };
  const captured = { ...grants, scripts };
  const authorized = commandChecks(captured, context);
  await admitChecks(captured, context);
  for (const [prefix, service] of authorized) {
    if (services.has(prefix)) throw new Error('Conflicting verification service: ' + prefix);
    services.set(prefix, service);
  }
  return services;
}

/** Retain one activation's listener and database lease through completion or cancellation. */
class ActivityEndpoint {
  private starting?: Promise<string>;
  private closing?: Promise<void>;
  private readonly cancel = () => void this.close().catch(() => undefined);

  /** Arm cancellation even if the caller has not started listening yet. */
  constructor(
    private readonly host: ReturnType<typeof serve>,
    private readonly signal: AbortSignal,
    private readonly lease?: { close(): Promise<void> },
  ) {
    signal.addEventListener('abort', this.cancel, { once: true });
  }

  /** Never rebind retired authority, even after a failed listen. */
  async start(directory?: string, path?: string) {
    if (this.closing || this.starting)
      throw new Error('Activity endpoint closed or already started');
    try {
      this.starting = this.host.start(directory, path);
      const url = await this.starting;
      this.signal.throwIfAborted();
      if (this.closing) throw new Error('Activity endpoint closed');
      return url;
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  /** Share teardown and its outcome across abort, explicit close and startup failure. */
  close() {
    return (this.closing ??= this.shutdown());
  }

  /** On cancellation disconnect an active SQL reader before draining its pending MCP request. */
  private async shutdown() {
    this.signal.removeEventListener('abort', this.cancel);
    await this.starting?.catch(() => undefined);
    const pending = this.host.close();
    if (this.signal.aborted) {
      try {
        await this.lease?.close();
      } finally {
        await pending;
      }
    } else await pending.finally(() => this.lease?.close());
  }
}
