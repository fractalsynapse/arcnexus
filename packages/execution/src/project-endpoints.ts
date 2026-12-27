import type { Context } from 'cordis';
import type { ParserAdapter } from '../../foundation/src/index.js';
import type { DataScope, Relation } from '../../data/src/index.js';
import type { resolveCapabilities } from '../../architecture/src/index.js';
import { LocalMcp, type McpObservation } from './mcp.js';
export type Observe = (name: string, error?: string, event?: McpObservation) => void;
type Grants = ReturnType<typeof resolveCapabilities>;
interface Runtime {
  scope: DataScope;
  relations: readonly Relation[];
  bash: ParserAdapter;
  sql: ParserAdapter;
  docker?: import('../../service/src/index.js').Broker;
}

/** Bind trusted executors and the authenticated scope before exposing parsers to a model. */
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
    service: context.service.bind(grants.services, runtime.docker),
    shell: context.shell.bind(grants.shell, runtime.bash),
    data: await context.data.analytics(runtime.scope, relations, runtime.sql),
  };
  const host = serve(endpoints, observe);
  return { start: host.start.bind(host), close: host.close.bind(host) };
}

export function serve(
  endpoints: Record<'shell' | 'data' | 'service', (args: unknown) => Promise<unknown>>,
  observe: Observe,
  validate?: () => Promise<void>,
) {
  return new LocalMcp((tool, args) => endpoints[tool.handler](args), observe, validate);
}
