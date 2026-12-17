export * from './project-turns.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { guestWorkspace } from './check-sandbox.js';
import { assertRepository, writeDocuments } from './git.js';
import { writeSnapshot, stackCommands, snapshotDigest } from './test-stack.js';
import { isDeepStrictEqual } from 'node:util';
import { orderedStageChecks } from './check-order.js';
import {
  commandChecks,
  checkExecutor,
  admitChecks,
  completeInputs,
  commandInputs,
  type CommandObservation,
} from './command-checks.js';
import { authorizedServices, type CommandService } from './command-channel.js';
import type { Client } from 'pg';
import type { ProjectScript } from './project-scripts.js';
import { confinedBash } from './bash.js';
import type { Context } from 'cordis';
import type { DataScope, Relation } from '../../data/src/index.js';
import { type ParserAdapter } from '../../foundation/src/index.js';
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
  const host = serve(endpoints, observe);
  return { start: host.start.bind(host), close: host.close.bind(host) };
}

function serve(
  endpoints: Record<'shell' | 'data', (args: unknown) => Promise<unknown>>,
  observe: Observe,
  validate?: () => Promise<void>,
) {
  return new LocalMcp(async (tool, args) => {
    await validate?.();
    return endpoints[tool.handler](args);
  }, observe);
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

type Selection = ActivitySelection & { authority: ActivityAuthority; documents?: boolean };
type Binding = Omit<NativeRuntime, 'workspace'> & { validate?: () => Promise<void> };
type ClaimedRuntime = Binding & {
  worktree: string;
  validate: () => Promise<void>;
  prepare?: () => Promise<Pick<NativeRuntime, 'checks' | 'stack'>>;
};

async function prepareBash(
  { authority, component, activity, documents }: Selection,
  runtime: Omit<NativeRuntime, 'scope'> & Pick<Binding, 'validate'>,
) {
  const { grants, scripts } = authority.inspect(component, activity, documents);
  return admitBash(authority, { ...grants, scripts }, runtime);
}

async function admitBash(
  authority: ActivityAuthority,
  grants: Checklist,
  runtime: Omit<NativeRuntime, 'scope'> & Pick<Binding, 'validate'>,
) {
  const scripts = grants.scripts ?? [];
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
  return endpoint(
    context,
    selection,
    runtime,
    (services) => prepareBash(selection, { ...runtime, services }),
    observe,
  );
}

/** A claimed activity can see only a fresh export of its assigned repository. */
export async function claimedProjectTools(
  context: Context,
  selection: Selection,
  runtime: ClaimedRuntime,
  observe: Observe,
) {
  return endpoint(
    context,
    selection,
    runtime,
    async (services) => {
      const run = async (input?: string) => {
        await runtime.validate();
        return withSnapshot(
          selection.authority,
          runtime,
          async (snapshot) => {
            const bash = await prepareBash(selection, { ...runtime, ...snapshot, services });
            await runtime.validate();
            if (input !== undefined) return bash(input);
          },
          selection.documents,
        );
      };
      await run();
      return run;
    },
    observe,
  );
}

type ExportRuntime = Pick<ClaimedRuntime, 'worktree' | 'checks' | 'stack' | 'signal' | 'prepare'>;
type Snapshot = Pick<NativeRuntime, 'workspace' | 'signal' | 'checks' | 'stack'>;

/** Probe candidate commands in the same disposable runtime without invoking their effects. */
export async function probeCommands(
  authority: ActivityAuthority,
  grants: Checklist,
  runtime: ExportRuntime & Pick<NativeRuntime, 'services'>,
) {
  await withSnapshot(authority, runtime, async (snapshot) => {
    const services = withAnalyst(runtime.services, async () => {
      throw new Error('Admission cannot execute SQL');
    });
    await admitBash(authority, grants, { ...snapshot, services });
  });
}

/** Use the same assigned export and managed provider binding for Host and model commands. */
async function withSnapshot<T>(
  authority: ActivityAuthority,
  runtime: ExportRuntime,
  run: (snapshot: Snapshot, source: string) => Promise<T>,
  documents = false,
) {
  const { worktree, signal } = runtime;
  signal.throwIfAborted();
  assertRepository(worktree, authority.source.root);
  const workspace = mkdtempSync(join(tmpdir(), 'arc-shell-'));
  try {
    if (documents) {
      writeDocuments(authority.source, workspace);
      return await run({ workspace, signal }, authority.source.revision);
    }
    const current = runtime.prepare ? { ...runtime, ...(await runtime.prepare()) } : runtime;
    const { digest } = writeSnapshot(worktree, workspace);
    const checks = snapshotChecks(current, digest, authority);
    const stack = snapshotStack(current, digest);
    return await run({ workspace, signal, checks, stack }, digest);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

type Stage = Parameters<ActivityAuthority['inspectChecks']>[0];

type Checklist = Parameters<typeof commandInputs>[0];
type Reuse = (
  required: Pick<CommandObservation, 'command' | 'inputs' | 'cwd'>,
) => CommandObservation | undefined;
type Execute = (command: string) => Promise<CommandObservation>;

/** Run a stage without model services or a steward's expected-failure policy. */
export function runStage(authority: ActivityAuthority, stage: Stage, runtime: ExportRuntime) {
  return checklist(authority, authority.inspectChecks(stage), runtime, (execute) =>
    orderedStageChecks(authority, stage, execute, (event) => event.status !== 0),
  );
}

/** A detached proof can only narrow a required checklist to its exact managed command. */
export function checkpointGrants(
  authority: ActivityAuthority,
  scope: { owner: string; activity: string; command: string; service: string },
) {
  const { owner, activity, command, service } = scope;
  const { grants, scripts } = authority.inspect(owner, activity);
  const { shell } = grants;
  if (!shell.verification.includes(command) || shell.checkServices?.[command] !== service)
    throw new Error('Checkpoint check differs from captured command or service: ' + command);
  return { ...grants, scripts, shell: { ...shell, verification: [command], optionalChecks: [] } };
}

export function runSelectedCheck(
  authority: ActivityAuthority,
  grants: Checklist,
  runtime: ExportRuntime,
  reuse: Reuse = () => undefined,
  regression?: CommandObservation['expected'],
) {
  const command = grants.shell.verification[0]!;
  return checklist(
    authority,
    grants,
    runtime,
    async (execute, initial) => [
      await observeRequired(grants.shell, command, initial, execute, reuse),
    ],
    regression,
  );
}

function observeRequired(
  shell: Checklist['shell'],
  command: string,
  initial: ReadonlyMap<string, CommandObservation['inputs']>,
  execute: Execute,
  reuse: Reuse,
) {
  const required = { command, inputs: initial.get(command)!, cwd: guestWorkspace };
  const managed = Object.hasOwn(shell.checkServices ?? {}, command);
  const prior = managed ? undefined : reuse(required);
  return prior ?? execute(command);
}

/** Only the activity's required commands can satisfy advancement. Resolve optional services separately. */
export function runActivityChecks(
  authority: ActivityAuthority,
  selection: ActivitySelection,
  runtime: ExportRuntime & Pick<ClaimedRuntime, 'validate'>,
  reuse: Reuse,
) {
  const { grants, scripts } = authority.inspectVerification(
    selection.component,
    selection.activity,
  );
  const shell = { ...grants.shell, optionalChecks: [] };
  if (!shell.verification.length) {
    runtime.signal.throwIfAborted();
    return Promise.resolve([]);
  }
  return checklist(authority, { ...grants, shell, scripts }, runtime, async (execute, initial) => {
    const results: CommandObservation[] = [];
    for (const command of shell.verification) {
      await runtime.validate();
      runtime.signal.throwIfAborted();
      results.push(await observeRequired(shell, command, initial, execute, reuse));
    }
    return results;
  });
}

function checklist(
  authority: ActivityAuthority,
  grants: Checklist,
  runtime: ExportRuntime,
  schedule: (
    execute: Execute,
    initial: ReadonlyMap<string, CommandObservation['inputs']>,
  ) => Promise<CommandObservation[]>,
  regression?: CommandObservation['expected'],
) {
  return withSnapshot(authority, runtime, async (snapshot, source) => {
    const { checks, signal } = snapshot;
    if (!checks) throw new Error('Missing Host verification context');
    const events = new Map<string, CommandObservation>();
    const retain = (event: CommandObservation) => {
      events.set(event.command, structuredClone(event));
      checks.retain(event);
    };
    const context = { ...checks, ...snapshot, expected: () => regression, retain };
    const { validate, initial } = checklistInputs(grants, context);
    const clients = commandChecks(grants, context);
    await admitChecks(grants, context);
    const results = await schedule(checkExecutor(clients, events, signal), initial);
    signal.throwIfAborted();
    if (snapshotDigest(runtime.worktree) !== source) throw new Error('Stage source changed');
    for (const event of results) validate(event);
    return results;
  });
}

function checklistInputs(
  grants: Parameters<typeof commandInputs>[0],
  context: Parameters<typeof commandInputs>[1],
) {
  const initial = new Map<string, CommandObservation['inputs']>();
  for (const command of grants.shell.verification) {
    const inputs = commandInputs(grants, context, command);
    if (!completeInputs(inputs)) throw new Error('Incomplete stage inputs: ' + command);
    initial.set(command, inputs);
  }
  const validate = ({ command, inputs }: CommandObservation) => {
    if (
      !isDeepStrictEqual(inputs, initial.get(command)) ||
      !isDeepStrictEqual(inputs, commandInputs(grants, context, command))
    )
      throw new Error('Stage inputs changed: ' + command);
  };
  return { validate, initial };
}

function snapshotStack({ stack, worktree }: ExportRuntime, expectedSource: string) {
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

function snapshotChecks(runtime: ExportRuntime, source: string, authority: ActivityAuthority) {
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

async function endpoint(
  context: Context,
  { authority, component, activity, documents }: Selection,
  runtime: Binding,
  prepare: (services: ReadonlyMap<string, CommandService>) => Promise<ParserAdapter>,
  observe: Observe,
) {
  const { grants } = authority.inspect(component, activity, documents);
  const scope = Object.freeze({ ...runtime.scope });

  const lease = await acquire(scope, grants.resources, runtime.openAnalyst);
  try {
    const data = lease
      ? await context.data.postgres(scope, lease.client, grants.resources)
      : context.data.emptyAnalytics();
    const host = serve({ shell: (input) => shell(input), data }, observe, runtime.validate);
    const services = withAnalyst(runtime.services, (args) => host.query(args));
    const shell = context.shell.bind(grants.shell, await prepare(services));
    runtime.signal.throwIfAborted();
    return new ActivityEndpoint(host, runtime.signal, lease);
  } catch (error) {
    await lease?.close();
    throw error;
  }
}

function withAnalyst(input: NativeRuntime['services'], query: CommandService) {
  const services = new Map(input);
  if (services.has('arc-sql')) throw new Error('Conflicting SQL service');
  services.set('arc-sql', query);
  return services;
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
  runtime: Omit<NativeRuntime, 'scope'>,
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
