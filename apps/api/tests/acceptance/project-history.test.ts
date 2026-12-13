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
  'project improvement findings group recurrence and distinguish delivery from observed effect',
  {
    skip: !hostedDatabase,
  },
  async (t) => {
    const { get, readArchitectMetrics, client, repository } = await historyGateway(t);
    const read = findingsReader(get);
    const record = improvementWriter(repository);
    await recordFindingInputs(repository + '-other', record);
    await record(4, approvedAssessment());
    await record(5, {
      architectureDelivery: batch,
      architectureDecision: { id: batch, action: 'approve' },
    });
    await verifyMergedFinding(record, read);
    await verifyImprovementMetrics(readArchitectMetrics);
    await recordObservedEffect(record);
    assert.equal((await read('?key=repeated-check')).findings[0].status, 'improved');
    const unresolved = await read('?status=unresolved');
    assert.deepEqual(
      unresolved.findings.map(({ key }: { key: string }) => key),
      ['missing-handoff'],
    );
    const mcp = await client.callTool({
      name: 'list_project_findings',
      arguments: { status: 'unresolved' },
    });
    assert.deepEqual(mcp.structuredContent, unresolved);
    await record(9, { check: { id: 'fixture', status: 1 } });
    await record(10, {
      stewardProposals: [authoredProposal('recurrence', 'repeated-check', 'reviewer', '9')],
    });
    assert.equal((await read('?key=repeated-check')).findings[0].status, 'open');
  },
);

const improvementExecution = 'improvement-execution';
const batch = 'approved-batch';
const citation = (sequence: number) => ({
  execution: improvementExecution,
  sequence: String(sequence),
});

function improvementWriter(repository: string) {
  return (sequence: number, detail: object, source = repository) =>
    append(source, improvementExecution, sequence, 'architecture', detail, 1, 0);
}

type RecordImprovement = ReturnType<typeof improvementWriter>;
type FindingReader = ReturnType<typeof findingsReader>;

function findingsReader(get: Read) {
  return async (filter = '') => {
    const response = await get('/findings' + filter);
    assert.equal(response.status, 200);
    return response.json();
  };
}
function authoredProposal(id: string, key: string, component: string, sequence = '1') {
  return {
    id,
    key,
    component,
    activity: 'assessment',
    boundary: component,
    observation: 'The check repeated',
    improvement: 'Reuse applicable results',
    success: 'Check runs once',
    comparison: {
      scenario: 'Repeat the same check on the same candidate',
      signal: 'Check executions',
    },
    observations: [sequence],
  };
}

async function recordFindingInputs(foreign: string, record: RecordImprovement) {
  await record(1, { stewardProposals: [authoredProposal('a', 'repeated-check', 'reviewer')] });
  await record(2, {
    stewardProposals: [
      authoredProposal('b', 'repeat-check-alias', 'architecture'),
      authoredProposal('c', 'missing-handoff', 'execution'),
    ],
  });
  await record(
    3,
    { stewardProposals: [authoredProposal('outside', 'foreign-only', 'execution')] },
    foreign,
  );
}

function approvedAssessment() {
  return {
    architectureExecution: { revision: commit },
    architectureOptimization: {
      mode: 'general',
      revision: commit,
      componentCount: 3,
      coverage: [{ component: 'reviewer', assessment: 'Observed a repeat' }],
      findings: [
        {
          key: 'repeated-check',
          components: ['reviewer'],
          relatedKeys: ['repeat-check-alias'],
          decision: 'address',
          reason: 'Reuse the check',
          paths: ['.arc/architecture/reviewer.yaml'],
        },
      ],
      proposal: { id: batch, paths: ['.arc/architecture/reviewer.yaml'] },
    },
  };
}

async function verifyMergedFinding(record: RecordImprovement, read: FindingReader) {
  const before = await read();
  assert.deepEqual(before.findings.map(({ key }: { key: string }) => key).sort(), [
    'missing-handoff',
    'repeated-check',
  ]);
  const repeated = before.findings.find(({ key }: { key: string }) => key === 'repeated-check');
  assert.deepEqual(repeated.components, ['architecture', 'reviewer']);
  assert.equal(repeated.proposalCount, 2);
  assert.deepEqual(repeated.relatedKeys, ['repeat-check-alias']);
  assert.equal(repeated.status, 'open');
  assert.deepEqual(repeated.latestReview, { ...citation(5), id: batch, action: 'approve' });
  await record(6, { outcome: { kind: 'merged', commit } });
  const landed = (await read('?key=repeated-check')).findings[0];
  assert.equal(landed.status, 'awaiting-effect');
  assert.deepEqual(landed.landing, { ...citation(6), commit });
  assert.deepEqual(landed.proposalSources, [
    { ...citation(1), id: 'a' },
    { ...citation(2), id: 'b' },
  ]);
}

async function verifyImprovementMetrics(readArchitectMetrics: Read) {
  const metrics = await readArchitectMetrics(improvementExecution);
  assert.equal(metrics.status, 200);
  const { optimization, usage } = await metrics.json();
  assert.deepEqual(
    [
      optimization.componentsAssessed,
      optimization.projectComponents,
      optimization.independentFindings,
      optimization.addressedFindings,
      optimization.proposedGuideFiles,
      optimization.landedGuideFiles,
    ],
    [1, 3, 1, 1, 1, 1],
  );
  assert.equal(usage.input_tokens.reported, null);
}

async function recordObservedEffect(record: RecordImprovement) {
  await record(7, { check: { id: 'fixture', status: 0 } });
  await record(8, {
    architectureOptimization: {
      mode: 'general',
      revision: commit,
      componentCount: 3,
      coverage: [],
      findings: [
        {
          key: 'repeated-check',
          components: ['reviewer'],
          decision: 'observe',
          reason: 'Same candidate and check inputs',
          comparison: {
            scenario: 'The same check',
            measure: 'Check executions',
            baseline: { ...citation(1), value: 'two' },
            followUp: { ...citation(7), value: 'one' },
            result: 'improved',
          },
        },
      ],
    },
  });
}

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
  const address = 'http://arc.test/projects/' + project.id;
  const read = (path: string) => platform.context.api(new Request(address + path, { headers }));
  return {
    get: (path: string) => read('/history' + path),
    readArchitectMetrics: (execution: string) =>
      read('/architect-executions/' + execution + '/metrics'),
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
