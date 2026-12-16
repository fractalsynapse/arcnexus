import type { Context } from 'cordis';
import type { DataScope, Relation } from '../../data/src/index.js';
import { parserSchema, type ParserAdapter } from '../../foundation/src/index.js';
import type { resolveCapabilities } from '../../architecture/src/index.js';
import { LocalMcp, type McpObservation } from './mcp.js';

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
  grants: ReturnType<typeof resolveCapabilities>,
  runtime: Runtime,
  observe: (name: string, error?: string, event?: McpObservation) => void,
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
  const host = new LocalMcp(tools, (tool, args) => endpoints[tool.handler](args), observe);
  return {
    start: (directory?: string, path?: string) => host.start(directory, path),
    close: () => host.close(),
  };
}
