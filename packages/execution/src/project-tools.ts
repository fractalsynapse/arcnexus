import { schedule, orderedStageChecks } from './check-order.js';
import { ActivityEndpoint } from './activity-endpoint.js';
export * from './project-turns.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { guestWorkspace } from './check-sandbox.js';
import { assertRepository, writeDocuments } from './git.js';
import { writeSnapshot, snapshotDigest } from './snapshot.js';
import { developmentServiceBroker } from './development-stack.js';
import type { DevelopmentStack } from './development-stack.js';
import { isDeepStrictEqual } from 'node:util';
import {
  commandChecks,
  permittedCommands,
  serviceGrants,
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
import type { DataScope } from '../../data/src/index.js';
import { ownedSuite, type ParserAdapter } from '../../foundation/src/index.js';
import type {
  ActivityAuthority,
  ActivitySelection,
  resolveCapabilities,
} from '../../architecture/src/index.js';
import type { LocalMcp } from './mcp.js';

import { serve, type Observe } from './project-endpoints.js';
export { projectTools } from './project-endpoints.js';
type Grants = ReturnType<typeof resolveCapabilities>;
interface NativeRuntime {
  services?: ReadonlyMap<string, CommandService>;
  stack?: DevelopmentStack;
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

type Selection = ActivitySelection & {
  authority: ActivityAuthority;
  documents?: boolean;
  committedDraft?: boolean;
};
type Binding = Omit<NativeRuntime, 'workspace'> & { validate?: () => Promise<void> };
type ClaimedRuntime = Binding & {
  worktree: string;
  validate: () => Promise<void>;
  prepare?: () => Promise<Pick<NativeRuntime, 'checks' | 'stack'>>;
};

type BashBinding = Omit<NativeRuntime, 'scope'> & Pick<Binding, 'validate'> & { results?: string };

async function prepareBash(
  { authority, component, activity, documents }: Selection,
  runtime: BashBinding,
) {
  const { grants, scripts } = authority.inspect(component, activity, documents);
  return admitBash(authority, { ...grants, scripts }, runtime);
}

async function admitBash(authority: ActivityAuthority, grants: Checklist, runtime: BashBinding) {
  const scripts = grants.scripts ?? [];
  const services = await activityServices(grants, runtime, scripts);
  const clients = scripts.filter(({ name }) => services.has(name));
  const commands = clients.map(({ name }) => name);
  return confinedBash({
    workspace: runtime.workspace,
    results: runtime.results,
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
    (services, results) => prepareBash(selection, { ...runtime, services, results }),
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
  const prepare: PrepareShell = async (services, results) => {
    const bound = { ...runtime, services, results };
    const run = async (input?: string) => {
      await runtime.validate();
      return withSnapshot(
        selection.authority,
        runtime,
        async (snapshot) => {
          const bash = await prepareBash(selection, { ...bound, ...snapshot });
          await runtime.validate();
          if (input !== undefined) return bash(input);
        },
        selection.documents && !selection.committedDraft,
      );
    };
    await run();
    return run;
  };
  return endpoint(context, selection, runtime, prepare, observe);
}

type ExportRuntime = Pick<ClaimedRuntime, 'worktree' | 'checks' | 'stack' | 'signal' | 'prepare'>;
type Snapshot = Pick<NativeRuntime, 'workspace' | 'signal' | 'checks' | 'stack'>;

export type CommandProbe = (
  grants: Checklist,
  runtime: Omit<ExportRuntime, 'signal'> & Pick<NativeRuntime, 'services'>,
) => Promise<void>;

/** One disposable export per admission. Every probe still resolves its own services and checks. */
export async function withCommandProbes(
  authority: ActivityAuthority,
  worktree: string,
  signal: AbortSignal,
  inspect: (probe: CommandProbe) => Promise<void>,
) {
  return withSnapshot(authority, { worktree, signal }, async ({ workspace }, source) => {
    await inspect(async (grants, runtime) => {
      signal.throwIfAborted();
      if (runtime.worktree !== worktree) throw Error('Foreign probe workspace');
      const prepared = { ...runtime, signal, ...(await runtime.prepare?.()) };
      const services = withAnalyst(runtime.services, async () => {
        throw new Error('Admission cannot execute SQL');
      });
      await admitBash(authority, grants, {
        workspace,
        signal,
        services,
        checks: snapshotChecks(prepared, source, authority),
        stack: snapshotStack(prepared, source),
      });
    });
    if (snapshotDigest(worktree) !== source) throw Error('Source changed during command admission');
    return source;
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
  const { grants, scripts } = authority.inspectVerification(owner, activity);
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
    return schedule(
      shell.verification,
      (left, right) => shell.parallelWith?.[right] === left,
      async (command) => {
        await runtime.validate();
        runtime.signal.throwIfAborted();
        return observeRequired(shell, command, initial, execute, reuse);
      },
    );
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
  const artifact = stack.artifact?.bind(stack);
  const note = stack.note?.bind(stack);
  if (!artifact || !note) throw new Error('Missing milestone service bindings');
  return {
    worktree: stack.worktree,
    config: stack.config,
    capture: stack.capture,
    expectedSource,
    artifact,
    note,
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

type PrepareShell = (
  services: ReadonlyMap<string, CommandService>,
  results?: string,
) => Promise<ParserAdapter>;

async function endpoint(
  context: Context,
  { authority, component, activity, documents }: Selection,
  runtime: Binding,
  prepare: PrepareShell,
  observe: Observe,
) {
  const { grants } = authority.inspect(component, activity, documents);
  const scope = Object.freeze({ ...runtime.scope });
  const broker = activityServiceBroker(runtime, grants.services ?? {}, authority);
  const service = context.service.bind(grants.services, broker);
  const lease = await acquire(scope, grants.resources, runtime.openAnalyst);
  let host: LocalMcp | undefined;
  try {
    const data = lease
      ? await context.data.postgres(scope, lease.client, grants.resources)
      : context.data.emptyAnalytics();
    host = serve({ shell: (input) => shell(input), data, service }, observe, runtime.validate);
    const services = withAnalyst(runtime.services, host.query.bind(host));
    const results =
      grants.shell.commands.length || grants.shell.scripts.length ? host.mountResults() : undefined;
    const shell = context.shell.bind(grants.shell, await prepare(services, results));
    runtime.signal.throwIfAborted();
    return new ActivityEndpoint(host, runtime.signal, lease);
  } catch (error) {
    await host?.close();
    await lease?.close();
    throw error;
  }
}

function activityServiceBroker(
  runtime: Binding,
  grants: NonNullable<Parameters<typeof developmentServiceBroker>[1]>,
  authority: Selection['authority'],
) {
  return developmentServiceBroker(runtime.stack, grants, runtime.signal, authority);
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
  const { shell } = grants;
  if (!permittedCommands(shell).length && !shell.diagnostics?.length) return services;
  if (!checks) throw new Error('Missing Host verification context');
  const context = { ...checks, signal, workspace, stack };
  const captured = { ...serviceGrants(grants, runtime.services ?? new Map()), scripts };
  if (shell.diagnostics) await bindDiagnostics(captured, context, services);
  const authorized = commandChecks(captured, context);
  await admitChecks(captured, context);
  for (const [prefix, service] of authorized) {
    if (services.has(prefix)) throw new Error('Conflicting verification service: ' + prefix);
    services.set(prefix, service);
  }
  return services;
}

/** Only diagnostics may append one source suite from the current owner's exported snapshot. */
async function bindDiagnostics(
  grants: Checklist,
  runtime: Parameters<typeof commandChecks>[1],
  services: Map<string, CommandService>,
) {
  const { shell } = grants;
  const probes = shell.diagnostics!;
  const isolated = {
    ...runtime,
    retain: (event: CommandObservation) => runtime.retain({ ...event, diagnosticOnly: true }),
  };
  const select = (verification: string[]) => ({
    ...grants,
    shell: { ...shell, verification, optionalChecks: [] },
  });
  const base = select(probes);
  await admitChecks(base, isolated);
  for (const [prefix, run] of commandChecks(base, isolated)) {
    if (services.has(prefix)) throw Error('Conflicting diagnostic service: ' + prefix);
    services.set(prefix, async (args) => {
      const command = [prefix, ...args].join(' ');
      if (probes.includes(command)) return run(args);
      const base = [prefix, ...args.slice(0, -1)].join(' ');
      if (!probes.includes(base) || !allowedSuite(runtime, shell.diagnosticOwner!, args.at(-1)))
        throw Error('Expected a single owned source suite');
      return commandChecks(select([command]), isolated).get(prefix)!(args);
    });
  }
}

function allowedSuite(
  { repository, workspace }: Parameters<typeof commandChecks>[1],
  owner: string,
  path?: string,
) {
  return (
    repository &&
    path &&
    ownedSuite(workspace, path, owner, Object.values(repository.authority.components))
  );
}
