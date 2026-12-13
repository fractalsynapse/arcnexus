import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { AgentInspection } from '../../architecture/src/index.js';
import { managedToolPath } from './app-server-endpoint.js';
import type { readToolFile } from './tool-files.js';

type Binding = AgentInspection['request']['options']['tools'][number];
type Arguments = Record<string, unknown>;

export interface McpObservation {
  call: string;
  phase: 'started' | 'completed' | 'refused';
  args?: Arguments;
  result?: unknown;
  durationMs?: number;
  readPath?: string;
}

/** Expose only the tool bindings captured for one native activation. */
export class LocalMcp {
  private readonly validator = new AjvJsonSchemaValidator();
  private path = `/${randomUUID()}`;
  private readonly listener = createServer(
    (request, response) => void this.serve(request, response),
  );
  private readonly bindings;
  private pending: Promise<unknown> = Promise.resolve();

  /** Compile the captured argument constraints before accepting any request. */
  constructor(
    tools: readonly Binding[],
    private readonly invoke: (tool: Binding, args: Arguments) => Promise<unknown>,
    private readonly observe: (name: string, error?: string, event?: McpObservation) => void,
  ) {
    this.bindings = new Map(
      tools.map((tool) => [
        tool.name,
        {
          tool,
          validate: this.validator.getValidator<Arguments>(tool.inputSchema),
        },
      ]),
    );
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
    this.listener.close();
    this.listener.closeAllConnections();
    await this.pending;
  }

  /** Serve one MCP exchange with no discoverable endpoint or remote origin. */
  private async serve(request: IncomingMessage, response: ServerResponse) {
    const address = this.listener.address();
    const host = address && typeof address !== 'string' ? `127.0.0.1:${address.port}` : '127.0.0.1';
    if (request.url !== this.path || request.headers.host !== host || request.headers.origin) {
      response.writeHead(404).end();
      return;
    }
    const server = new Server({ name: 'arcnexus', version: '1' }, { capabilities: { tools: {} } });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    server.setRequestHandler(ListToolsRequestSchema, () => this.listTools());
    server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
      const result = this.pending.then(() => this.call(params.name, params.arguments ?? {}));
      this.pending = result.catch(() => {});
      return result;
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, await this.requestBody(request));
    } catch {
      if (!response.headersSent) response.writeHead(500).end();
    } finally {
      await server.close();
    }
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

  /** Refuse unmapped tools and invalid input before dispatch and retain their diagnostics. */
  private async call(name: string, args: Arguments) {
    const call = randomUUID();
    const start = performance.now();
    try {
      this.observe(name, undefined, { call, phase: 'started', args });
      const binding = this.bindings.get(name);
      if (!binding) throw new Error(`Operation ${name} is not mapped to this activity`);
      const validation = binding.validate(args);
      if (!validation.valid) throw new Error(validation.errorMessage);
      const response = toolResponse(binding.tool, await this.invoke(binding.tool, validation.data));
      this.observe(name, undefined, {
        call,
        phase: 'completed',
        result: response,
        readPath: response.structuredContent?.path,
        durationMs: performance.now() - start,
      });
      return response;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const result = { isError: true, content: [{ type: 'text' as const, text: reason }] };
      this.observe(name, reason, {
        call,
        phase: 'refused',
        result,
        durationMs: performance.now() - start,
      });
      return result;
    }
  }
}

/** Present read bytes literally while retaining their exact machine-readable fields. */
function toolResponse(tool: Binding, result: unknown) {
  if (tool.handler !== 'read')
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
  const read = result as ReturnType<typeof readToolFile>;
  const header = `Path: ${read.path}\nSHA-256: ${read.sha256}`;
  return {
    structuredContent: read,
    content: [{ type: 'text' as const, text: `${header}\n\n${read.text}` }],
  };
}
