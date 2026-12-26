import { ResultEvidence } from './result-evidence.js';
import { QueryFailure } from '../../data/src/index.js';
import { InterruptedProcess } from './process.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { projectToolBindings } from '../../architecture/src/index.js';
import { managedToolPath } from './app-server-endpoint.js';

type Binding = (typeof projectToolBindings)[number];
type Arguments = Record<string, unknown>;

export interface McpObservation {
  call: string;
  parentCall?: string;
  phase: 'started' | 'completed' | 'refused' | 'failed' | 'interrupted';
  args?: Arguments;
  result?: unknown;
  durationMs?: number;
}

const validator = new AjvJsonSchemaValidator();
function validateArguments(tool: Binding) {
  return validator.getValidator<Arguments>(tool.inputSchema);
}

const active = new AsyncLocalStorage<{ host: LocalMcp; call: string; signal: AbortSignal }>();

/** Combine the caller's lifetime with the activation only for disposable shell work. */
export function shellSignal(activation: AbortSignal) {
  const request = active.getStore();
  return request ? AbortSignal.any([activation, request.signal]) : activation;
}

/** Expose only the tool bindings captured for one native activation. */
export class LocalMcp {
  private readonly evidence = new ResultEvidence();
  private mounted = false;
  private readonly lifetime = new AbortController();
  private path = `/${randomUUID()}`;
  private readonly listener = createServer((request, response) => {
    // The next turn can bind a new listener at the same relay path.
    response.shouldKeepAlive = false;
    void this.serve(request, response);
  });
  private readonly bindings;
  private pending: Promise<unknown> = Promise.resolve();

  /** Compile the captured argument constraints before accepting any request. */
  constructor(
    private readonly invoke: (tool: Binding, args: Arguments) => Promise<unknown>,
    private readonly observe: (name: string, error?: string, event?: McpObservation) => void,
    private readonly validate?: () => Promise<void>,
  ) {
    this.bindings = new Map<
      string,
      { tool: Binding; validate: ReturnType<typeof validateArguments> }
    >(
      projectToolBindings.map((tool) => [
        tool.name,
        {
          tool,
          validate: validateArguments(tool),
        },
      ]),
    );
  }

  /** Supply only this activation’s retained bytes to the confined shell. */
  mountResults() {
    this.mounted = true;
    return this.evidence.storage();
  }

  /** Bind to loopback or the receipt-local socket exposed to the trusted launcher. */
  async start(directory?: string, path?: string) {
    if (directory && path) this.path = path;
    const socketPath = directory && managedToolPath(directory, this.path);
    await new Promise<void>((resolve, reject) => {
      this.listener.once('error', reject);
      const ready = () => {
        this.listener.off('error', reject);
        resolve();
      };
      if (socketPath) this.listener.listen(socketPath, ready);
      else this.listener.listen(0, '127.0.0.1', ready);
    });
    const address = this.listener.address();
    if (!address) throw new Error('No local MCP endpoint');
    const host = typeof address === 'string' ? '127.0.0.1' : `127.0.0.1:${address.port}`;
    return `http://${host}${this.path}`;
  }

  /** Stop accepting calls and wait for effects already in flight. */
  async close() {
    this.lifetime.abort(new Error('Activity endpoint closed'));
    this.listener.close();
    this.listener.closeAllConnections();
    await this.pending;
    this.evidence.close();
  }

  /** Serve one MCP exchange with no discoverable endpoint or remote origin. */
  private async serve(request: IncomingMessage, response: ServerResponse) {
    const address = this.listener.address();
    const host = address && typeof address !== 'string' ? `127.0.0.1:${address.port}` : '127.0.0.1';
    if (request.url !== this.path || request.headers.host !== host || request.headers.origin) {
      response.writeHead(404).end();
      return;
    }
    const server = new Server(
      { name: 'arcnexus', version: '1' },
      { capabilities: { tools: {}, resources: {} } },
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const client = new AbortController();
    response.once('close', () => {
      if (!response.writableFinished) client.abort(new Error('MCP client disconnected'));
    });
    this.bind(server, client.signal);
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, await this.requestBody(request));
    } catch {
      if (!response.headersSent) response.writeHead(500).end();
    } finally {
      await server.close();
    }
  }

  /** Bind activation-local resources and serialize project tool effects. */
  private bind(server: Server, client: AbortSignal) {
    server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: [] }));
    server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
      await this.validate?.();
      return this.evidence.read(params.uri);
    });
    server.setRequestHandler(ListToolsRequestSchema, () => this.listTools());
    server.setRequestHandler(CallToolRequestSchema, ({ params }, extra) => {
      const signal = AbortSignal.any([this.lifetime.signal, client, extra.signal]);
      const result = this.pending.then(() =>
        this.call(params.name, params.arguments ?? {}, signal),
      );
      this.pending = result.catch(() => {});
      return result;
    });
  }

  /** Retain the exact requested discovery response before returning it without dispatching a tool. */
  private listTools() {
    const result = {
      tools: [...this.bindings.values()].map(({ tool: { handler: _handler, ...tool } }) => tool),
    };
    this.observe('tools/list', undefined, {
      call: randomUUID(),
      phase: 'completed',
      result,
    });
    return result;
  }

  /** Give the SDK complete parsed input instead of imposing its HTTP body-size default on valid tools. */
  private async requestBody(request: IncomingMessage) {
    const chunks: Buffer[] = [];
    for await (const chunk of request)
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
  }

  /** Nested script reads use the same validation, authorization, diagnostics and full evidence. */
  async query(args: string[]) {
    const usage = `arc-sql SQL | arc-sql --stdin | arc-sql --index | arc-sql --describe RELATION
Read-only. JSON rows on stdout. Prefer scalar projections and grouped queries.
Example with Bash and jq when authorized (substitute an available relation):
bash <<'SCRIPT'
set -euo pipefail
rows=$(arc-sql --stdin <<'SQL'
SELECT run, count(*) AS attempts FROM activities GROUP BY run
SQL
)
jq -e 'all(.[]; (.attempts | tonumber) > 0)' <<< "$rows" >/dev/null
jq -c '.[] | [ .run, .attempts ]' <<< "$rows"
SCRIPT
`;
    const [input, relation] = args;
    const describe = input === '--describe';
    if (!input || (describe ? args.length !== 2 || !relation : args.length !== 1))
      throw new Error(usage.trim());
    if (input === '--help' || input === '-h') return { status: 0, stdout: usage, stderr: '' };
    const request =
      describe || input === '--index' ? { action: 'index' } : { action: 'sql', exec: input };
    const result = await this.call('data', request);
    const text = result.content[0]!.text + '\n';
    if ('isError' in result && result.isError) return { status: 1, stderr: text, stdout: '' };
    if (!describe) return { status: 0, stdout: text, stderr: '' };
    const { relations, fieldFormat } = JSON.parse(text);
    const match = relations.find((entry: { name: string }) => entry.name === relation);
    if (!match) throw new Error('Relation unavailable: ' + relation);
    return { status: 0, stdout: JSON.stringify({ ...match, fieldFormat }) + '\n', stderr: '' };
  }

  /** Validate the captured binding and propagate its call identity through nested commands. */
  private async dispatch(name: string, args: Arguments, signal: AbortSignal) {
    if (signal.aborted) throw new InterruptedProcess(signal.reason, { stdout: '', stderr: '' });
    const binding = this.bindings.get(name);
    if (!binding) throw new Error(`Tool ${name} is not mapped to this activity`);
    const validation = binding.validate(args);
    if (!validation.valid) throw new Error(validation.errorMessage);
    await this.validate?.();
    if (signal.aborted) throw new InterruptedProcess(signal.reason, { stdout: '', stderr: '' });
    const output = await this.invoke(binding.tool, validation.data);
    const response = { content: [{ type: 'text' as const, text: JSON.stringify(output) }] };
    const failed = binding.tool.handler === 'shell' && hasFailedExit(output);
    const result = failed ? { ...response, isError: true } : response;
    return { failed, result };
  }

  /** Refuse unmapped tools and invalid input before dispatch and retain their diagnostics. */
  private async call(name: string, args: Arguments, lifetime?: AbortSignal) {
    const parent = active.getStore();
    const source = parent?.host === this ? parent : undefined;
    const parentCall = source?.call;
    const signal = lifetime ?? source?.signal ?? this.lifetime.signal;
    const identity = { call: randomUUID(), ...(parentCall && { parentCall }) };
    const start = performance.now();
    this.observe(name, undefined, { ...identity, phase: 'started', args });
    const { phase, reason, result } = await active
      .run({ host: this, call: identity.call, signal }, () => this.dispatch(name, args, signal))
      .then(
        ({ failed, result }) => ({
          phase: failed ? ('failed' as const) : ('completed' as const),
          result,
          reason: undefined,
        }),
        errorResponse,
      );
    if (!parentCall) {
      const header = this.evidence.retain(identity.call, result.content[0]!.text, this.mounted);
      result.content.unshift(header);
    }
    this.observe(name, reason, {
      ...identity,
      phase,
      result,
      durationMs: performance.now() - start,
    });
    return result;
  }
}

function hasFailedExit(value: unknown) {
  return value !== null && typeof value === 'object' && 'status' in value && value.status !== 0;
}

function errorResponse(error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  const classified = error instanceof InterruptedProcess || error instanceof QueryFailure;
  const phase = classified ? error.outcome : ('refused' as const);
  const partial = error instanceof InterruptedProcess ? { status: null, ...error.output } : {};
  const text = classified ? JSON.stringify({ outcome: phase, ...partial, reason }) : reason;
  return { reason, phase, result: { isError: true, content: [{ type: 'text' as const, text }] } };
}
