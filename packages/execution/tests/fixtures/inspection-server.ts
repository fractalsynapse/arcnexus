import { request } from 'node:http';
import { text } from 'node:stream/consumers';
import { managedToolPath } from '../../src/app-server.js';
import assert from 'node:assert/strict';
import type { AgentInspection } from '../../../architecture/src/index.js';
import {
  AppServerHarness,
  type AppServerPort,
  type AppServerNotification,
} from '../../src/app-server-harness.js';
import { codexTrustFeatures } from '../../src/codex-harness.js';

/** Record the actual adapter boundary and query its production activity endpoint. */
export class InspectionServer implements AppServerPort {
  readonly harness = new AppServerHarness(this, 'inspection-worker');
  readonly calls: { method: string; params: any }[] = [];
  readonly listings: any[] = [];
  readonly refusals: any[] = [];
  private url = '';
  private notify?: (event: AppServerNotification) => void;

  /** Allow a managed socket probe in place of the default loopback discovery. */
  constructor(private readonly socketProbe?: (url: string) => Promise<void>) {}

  /** Retain complete protocol parameters and drive an isolated completed turn. */
  async request(method: string, params: any): Promise<unknown> {
    this.calls.push({ method, params });
    if (method === 'thread/start') {
      this.url = params.config.mcp_servers.arcnexus.url;
      return { thread: { id: 'inspection-thread' }, model: params.model };
    }
    if (method === 'turn/start') {
      if (this.socketProbe) await this.socketProbe(this.url);
      else await this.probe(params.input[0].text);
      this.publish('item/completed', {
        item: {
          id: 'answer',
          type: 'agentMessage',
          phase: 'final_answer',
          text: '{"kind":"completed"}',
        },
      });
      this.publish('turn/completed', { turn: { id: 'inspection-turn', status: 'completed' } });
      return { turn: { id: 'inspection-turn' }, model: params.model };
    }
    return {};
  }

  /** Bind notifications to the adapter's actual subscription. */
  subscribe(_thread: string, notify: (event: AppServerNotification) => void) {
    this.notify = notify;
    return () => {
      this.notify = undefined;
    };
  }

  /** Inspect capabilities and refuse disjoint operations through the advertised endpoint. */
  private async probe(input: string) {
    const listing = await this.rpc('tools/list');
    this.listings.push(listing);
    const other = listing.tools.some((tool: any) => tool.name === 'inspect-read')
      ? 'inspect-list'
      : 'inspect-read';
    const refusals = [];
    for (const name of [other, 'shell'])
      refusals.push(await this.rpc('tools/call', { name, arguments: {} }));
    this.refusals.push(refusals);
    if (input.includes('Fixture mode: clarification') && !input.includes('clarifications:'))
      await this.rpc('tools/call', {
        name: 'inspect-question',
        arguments: { question: 'Which exact context survives?' },
      });
  }

  /** Perform a real local MCP exchange, retaining the complete response. */
  private async rpc(method: string, params?: unknown): Promise<any> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const body = (await response.json()) as any;
    assert.equal(response.ok, true);
    assert.equal(body.error, undefined);
    return body.result;
  }

  /** Deliver protocol events before the start reply to exercise real adapter buffering. */
  private publish(method: string, params: Record<string, unknown>) {
    this.notify!({
      method,
      params: { threadId: 'inspection-thread', turnId: 'inspection-turn', ...params },
    });
  }

  /** Compare complete received protocol input and options with shared-builder inspection. */
  assertParity(view: AgentInspection, last = false) {
    const options = view.request.options;
    const threads = this.calls.filter(({ method }) => method === 'thread/start');
    const turns = this.calls.filter(({ method }) => method === 'turn/start');
    const index = last ? threads.length - 1 : 0;
    const url = threads[index]!.params.config.mcp_servers.arcnexus.url;
    assert.deepEqual(threads[index]!.params, expectedThread(options, url));
    assert.deepEqual(turns[index]!.params, {
      threadId: 'inspection-thread',
      input: [{ type: 'text', text: view.request.input, text_elements: [] }],
      effort: options.modelReasoningEffort,
      outputSchema: options.outputSchema,
    });
    assert.deepEqual(this.listings[index], {
      tools: options.tools.map(({ handler: _handler, ...tool }) => tool),
    });
    for (const refusal of this.refusals[index]) {
      assert.equal(refusal.isError, true);
      assert.match(refusal.content[0].text, /not mapped to this activity/);
    }
    assert.doesNotMatch(
      view.request.input,
      /Approved native guidance sentinel|Approved skill sentinel/,
    );
    return { calls: this.calls, listings: this.listings, refusals: this.refusals };
  }
}

/** Specify the public protocol independently of the production parameter assembler. */
function expectedThread(options: AgentInspection['request']['options'], url: string) {
  const cwd = options.workingDirectory;
  return {
    cwd,
    environments: [{ environmentId: 'inspection-worker', cwd, runtimeWorkspaceRoots: [cwd] }],
    model: options.model,
    allowProviderModelFallback: false,
    ephemeral: true,
    approvalPolicy: 'never',
    permissions: 'arcnexus',
    config: {
      default_permissions: 'arcnexus',
      features: codexTrustFeatures,
      mcp_servers: { arcnexus: { url, required: true, default_tools_approval_mode: 'approve' } },
      permissions: {
        arcnexus: {
          filesystem: { ':minimal': 'read', [cwd]: 'read' },
          network: { enabled: false },
        },
      },
      web_search: options.webSearchMode,
    },
  };
}

export function invoke(directory: string, url: string, name: string, args: object = {}) {
  const path = new URL(url).pathname;
  const socketPath = managedToolPath(directory, path);
  const headers = {
    host: '127.0.0.1',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  const params = { name, arguments: args };
  return new Promise<{ isError?: boolean; content: { text: string }[] }>((resolve, reject) => {
    const rpc = request({ socketPath, path, method: 'POST', headers }, (response) => {
      text(response)
        .then((body) => {
          assert.equal(response.headers.connection, 'close');
          resolve(JSON.parse(body).result);
        })
        .catch(reject);
    });
    rpc.on('error', reject);
    rpc.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }));
  });
}
