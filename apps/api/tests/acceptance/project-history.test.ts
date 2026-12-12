import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import type { Client as Postgres } from 'pg';
import { hostedProjectCoordination, Journal } from '../../../../packages/coordination/src/index.js';
import { operatorMcpHttp, operatorMcpPlugin } from '../../../mcp/src/index.js';
import { apiPlugin, serveApi } from '../../src/index.js';
import { append, hostedDatabase, hostedFixture } from '../fixtures/hosted-platform.js';

export const suite = { owner: 'api-app', level: 'acceptance', tags: ['postgresql'] } as const;

const commit = 'f'.repeat(40);
type Read = (path: string) => Promise<Response>;

test(
  'discover and retrieve project history without a Host mount',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, client, database, repository, principal, revision } = await historyGateway(t);
    const { completed, failed } = await recordOutcomes(repository);
    const receipt = await recordReceipt(database, repository, principal, completed, revision);
    await verifyOutcomeSearch(get, completed);
    await verifyExactRead(get, completed, failed);
    await verifyReceiptSearch(get, client, receipt);
    await verifyStoredArtifact(get, repository);
  },
);

async function verifyStoredArtifact(get: Read, repository: string) {
  const coordination = hostedProjectCoordination({
    project: repository,
    worker: 'fixture-evidence-writer',
    connectionString: hostedDatabase!,
  });
  const writer = coordination.admit(repository, 'Retain the complete check log');
  assert.ok(writer instanceof Journal);
  const reference = '/worker-no-longer-present/fixture-check.log';
  const registration = writer.record({ artifact: reference });
  await captureArtifact(writer, reference);
  const read = await get('/artifacts/' + registration.sequence + '?execution=' + writer.taskID);
  assert.equal(read.status, 200);
  const data = await read.json();
  assert.equal(Buffer.from(data.base64, 'base64').toString(), 'postgres checkpoint proof');
  const found = await get('/search?kind=artifact&query=checkpoint');
  assert.equal(found.status, 200);
  assert.equal((await found.json()).entries[0]?.sequence, registration.sequence);
}

async function captureArtifact(writer: Journal, reference: string) {
  try {
    writer.retainArtifact(reference, Buffer.from('postgres checkpoint proof'));
    const catalog = (await writer.projectHistory?.('catalog', {})) as { types: { kind: string }[] };
    assert.ok(catalog.types.some(({ kind }) => kind === 'artifact'));
    writer.finish({ kind: 'satisfied' });
  } finally {
    writer.close();
  }
}

async function historyGateway(t: TestContext) {
  const { token, platform, repository, database } = await hostedFixture(t);
  const headers = { authorization: 'Bearer ' + token };
  const scope = await platform.authenticate(
    new Request('http://arc.test/', { headers }),
    'platform',
  );
  assert.ok(scope);
  const project = await platform.context.catalog.add(scope.principal, { remote: repository });
  await platform.context.use(apiPlugin(platform.authenticate));
  await platform.context.use(operatorMcpPlugin);
  const address = 'http://arc.test/projects/' + project.id + '/history';
  return {
    get: (path: string) => platform.context.api(new Request(address + path, { headers })),
    client: await connectMcp(t, platform, project.id, headers),
    database,
    repository,
    principal: scope.principal,
    revision: project.revision,
  };
}

async function recordOutcomes(repository: string) {
  const completed = randomUUID();
  const failed = randomUUID();
  const record = (execution: string, sequence: number, outcome: object, source = repository) =>
    append(source, execution, sequence, 'delivery', { outcome }, sequence, 0);
  await record(completed, 1, { kind: 'blocked', reason: 'Review architecture proposal.' });
  await record(completed, 2, { kind: 'merged', commit });
  const failure = { kind: 'failed', reason: 'PostgreSQL fixture lost' };
  await record(failed, 3, failure);
  await record(randomUUID(), 4, failure, repository + '-other');
  return { completed, failed };
}

async function verifyOutcomeSearch(get: Read, completed: string) {
  const catalog = await get('');
  assert.equal(catalog.status, 200);
  assert.ok((await catalog.json()).types.some(({ kind }: { kind: string }) => kind === 'outcome'));
  const approval = await get('/search?kind=outcome&query=approval');
  assert.equal(approval.status, 200);
  assert.deepEqual((await approval.json()).entries, []);
  const search = await get('/search?kind=outcome&query=PostgreSQL');
  assert.equal(search.status, 200);
  assert.deepEqual(
    (await search.json()).entries.map(({ sequence }: { sequence: string }) => sequence),
    ['3'],
  );
  const delivered = await get('/search?kind=outcome&execution=' + completed);
  assert.equal(delivered.status, 200);
  assert.deepEqual(
    (await delivered.json()).entries.map(({ summary }: { summary: string }) => summary),
    ['merged'],
  );
}

async function verifyExactRead(get: Read, completed: string, failed: string) {
  const original = await get('/observations/2?execution=' + completed);
  assert.equal(original.status, 200);
  assert.deepEqual((await original.json()).observation.outcome, { kind: 'merged', commit });
  const wait = await get('/observations/1?execution=' + completed);
  assert.equal((await wait.json()).observation.outcome.kind, 'blocked');
  assert.equal((await get('/observations/2?execution=' + failed)).status, 409);
}

async function verifyReceiptSearch(get: Read, client: Client, receipt: string) {
  const search = await get('/search?kind=receipt&query=fixture');
  assert.equal(search.status, 200);
  const found = await search.json();
  assert.equal(found.entries.length, 1);
  const { receipt: id, state, outcome, commit: landed } = found.entries[0];
  assert.deepEqual([id, state, outcome, landed], [receipt, 'finished', 'merged', commit]);
  assert.ok(
    (await client.listTools()).tools.some(({ name }) => name === 'project_history_catalog'),
  );
  const viaMcp = await client.callTool({
    name: 'search_project_history',
    arguments: { kind: 'receipt', query: 'fixture' },
  });
  assert.deepEqual(viaMcp.structuredContent, found);
}

async function recordReceipt(
  database: Postgres,
  repository: string,
  principal: string,
  execution: string,
  revision: string,
) {
  const id = randomUUID();
  await database.query(
    `WITH source AS (
       INSERT INTO arcnexus_coordination.sqlite_imports (project,digest)
       VALUES ($1,'fixture') RETURNING project
     )
     INSERT INTO arcnexus_coordination.hosted_projects (project,digest,receipt)
     SELECT project,'fixture','{}' FROM source`,
    [repository],
  );
  const request = { command: 'architecture_update', feedback: 'fixture' };
  const outcome = { kind: 'merged', commit };
  await database.query(
    `INSERT INTO arcnexus_coordination.workflow_requests
     (project,id,principal,execution,revision,request,state,outcome)
     VALUES ($1,$2,$3,$4,$5,$6,'finished',$7)`,
    [repository, id, principal, execution, revision, request, outcome],
  );
  return id;
}

async function connectMcp(
  t: TestContext,
  platform: Awaited<ReturnType<typeof hostedFixture>>['platform'],
  project: string,
  headers: { authorization: string },
) {
  const { server, url } = await serveApi(
    operatorMcpHttp(platform.context.operatorMcp, platform.authenticate),
  );
  const client = new Client({ name: 'history-test', version: '1' });
  t.after(async () => {
    await client.close();
    server.close();
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + '/projects/' + project + '/mcp'), {
      requestInit: { headers },
    }),
  );
  return client;
}
