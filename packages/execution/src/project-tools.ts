import { commandChecks } from './command-checks.js';
import type { CommandService } from './command-channel.js';
import { projectScripts } from './project-scripts.js';
import type { Client } from 'pg';
import { confinedBash } from './bash.js';
import type { Context } from 'cordis';
import type { DataScope, Relation } from '../../data/src/index.js';
import { parserSchema, type ParserAdapter } from '../../foundation/src/index.js';
import type { Capture, resolveCapabilities } from '../../architecture/src/index.js';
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
) {
  const host = new LocalMcp(tools, (tool, args) => endpoints[tool.handler](args), observe);
  return {
    start: (directory?: string, path?: string) => host.start(directory, path),
    close: () => host.close(),
  };
}

/** Admit an exported workspace and a dedicated login before opening a project MCP listener. */
export async function nativeProjectTools(
  context: Context,
  grants: Grants,
  runtime: {
    capture?: Capture;
    services?: ReadonlyMap<string, CommandService>;
    checks?: Omit<Parameters<typeof commandChecks>[1], 'signal' | 'workspace'>;
    workspace: string;
    signal: AbortSignal;
    scope: DataScope;
    client: Client;
  },
  observe: Observe,
) {
  const { workspace, signal, scope, client } = runtime;
  const bash = await confinedBash({
    workspace,
    signal,
    version: grants.bash,
    source: runtime.capture?.source,
    executables: grants.shell.commands,
    services: activityServices(grants, runtime),
    scripts: projectScripts(grants.shell.scripts, runtime.capture),
  });
  const data = await context.data.postgres(scope, client, grants.resources);
  return serve({ shell: context.shell.bind(grants.shell, bash), data }, observe);
}

/** A service cannot replace the Host check runner or grant checks outside the captured activity. */
function activityServices(grants: Grants, runtime: Parameters<typeof nativeProjectTools>[2]) {
  const services = new Map(runtime.services);
  if (!grants.shell.verification.length && !grants.shell.optionalChecks?.length) return services;
  const { checks, signal, workspace } = runtime;
  if (!checks) throw new Error('Missing Host verification context');
  const authorized = commandChecks(grants, { ...checks, signal, workspace });
  for (const [prefix, service] of authorized) {
    if (services.has(prefix)) throw new Error('Conflicting verification service: ' + prefix);
    services.set(prefix, service);
  }
  return services;
}
