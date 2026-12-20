import { hostedHostPlugin } from '../../src/index.js';
import { teamPlugin } from '../../../../packages/team/src/index.js';
import { architecturePlugin } from '../../../../packages/architecture/src/index.js';
import { agentPlugin } from '../../../../packages/agent/src/index.js';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import {
  commandsPlugin,
  hostedCommandsDataPlugin,
} from '../../../../packages/commands/src/index.js';
import {
  Coordination,
  type WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import { RoundConsumptionFixture } from '../../../../packages/execution/tests/fixtures/round-consumption.js';
import { dataPlugin } from '../../../../packages/data/src/index.js';
import { apiPlugin } from '../../../api/src/index.js';
import { databaseSetupPlugin } from '../../../db/src/index.js';
import { operatorMcpPlugin } from '../../../mcp/src/index.js';

export const connectionString = process.env.ARC_TEST_DATABASE_URL;
export type Api = (request: Request) => Promise<Response>;

export async function fixture(t: TestContext) {
  const project = new RoundConsumptionFixture(
    t,
    'https://github.com/example/' + randomUUID() + '.git',
  );
  const { remote, revision } = project.architecture.capture(project.root).source;
  const sqlite = new Coordination(project.storage);
  const seed = sqlite.admit(remote, 'Fixture admission');
  assert.ok('record' in seed);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  const database = new Client({ connectionString });
  await database.connect();
  t.after(() => database.end());
  const setup = new Context();
  await setup.use(databaseSetupPlugin(database));
  await setup.databaseSetup.migrate();
  await setup.databaseSetup.cutover(project.storage, remote);
  return { database, remote, revision, project };
}

export function commandClient(api: Api) {
  return (path: string, method = 'GET', body?: object) =>
    api(
      new Request('http://arc.local/projects/fixture/commands' + path, {
        method,
        body: body && JSON.stringify(body),
      }),
    );
}

export async function gateway(
  t: TestContext,
  requests: WorkflowRequests,
  remote: string,
  revision: string,
  stagingHead = async (_baseline: string) => revision,
  stagingRecovery?: { revision: string; runtime: { image: string; base: string } },
) {
  const context = new Context();
  await context.use(dataPlugin(({ scope }) => scope.project === 'fixture'));
  const binding = { remote, revision, stagingHead, stagingRecovery };
  await context.use(hostedCommandsDataPlugin(requests, async () => binding));
  await context.use(
    apiPlugin(
      (_request, project) => ({ project, principal: 'isolated-operator' }),
      undefined,
      (_scope, signal) => requests.watchReceipts(remote, signal),
    ),
  );
  await context.use(operatorMcpPlugin);
  const server = context.operatorMcp({ project: 'fixture', principal: 'isolated-operator' });
  const client = new McpClient({ name: 'isolated-operator', version: '1' });
  const [caller, transport] = InMemoryTransport.createLinkedPair();
  await server.connect(transport);
  await client.connect(caller);
  t.after(() => Promise.all([server.close(), client.close()]));
  return { api: context.api, mcp: client };
}

export async function commands(project: RoundConsumptionFixture, remote: string, request?: string) {
  const host = new Context();
  for (const plugin of [teamPlugin, architecturePlugin, agentPlugin]) await host.use(plugin);
  await host.use(
    hostedHostPlugin(project.storage, {
      project: remote,
      worker: 'isolated-host',
      ...(request && { request, exclusivePublication: true }),
      connectionString: connectionString!,
    }),
  );
  await host.use(commandsPlugin);
  return host.commands;
}
