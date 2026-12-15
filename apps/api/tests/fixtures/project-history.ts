import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { TestContext } from 'node:test';
import { operatorMcpHttp, operatorMcpPlugin } from '../../../mcp/src/index.js';
import { apiPlugin, serveApi } from '../../src/index.js';
import { append, hostedFixture } from './hosted-platform.js';

export async function historyGateway(t: TestContext, hosted = false) {
  const { token, platform, repository, database } = await hostedFixture(t, false, false, hosted);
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

export const improvementExecution = 'improvement-execution';
export const batch = 'approved-batch';
export const citation = (sequence: number) => ({
  execution: improvementExecution,
  sequence: String(sequence),
});

export function improvementWriter(repository: string) {
  return (sequence: number, detail: object, source = repository) =>
    append(source, improvementExecution, sequence, 'architecture', detail, 1, 0);
}

export type RecordImprovement = ReturnType<typeof improvementWriter>;
export type FindingReader = ReturnType<typeof findingsReader>;

export function findingsReader(get: Read) {
  return async (filter = '') => {
    const response = await get('/findings' + filter);
    assert.equal(response.status, 200);
    return response.json();
  };
}
export function authoredProposal(id: string, key: string, component: string, sequence = '1') {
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

export const commit = 'f'.repeat(40);
export type Read = (path: string) => Promise<Response>;

export function approvedAssessment() {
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

export async function admitHistory(
  database: Awaited<ReturnType<typeof hostedFixture>>['database'],
  repository: string,
) {
  await database.query(
    `WITH source AS (
       INSERT INTO arcnexus_coordination.sqlite_imports (project,digest)
       VALUES ($1,'fixture') RETURNING project
     )
     INSERT INTO arcnexus_coordination.hosted_projects (project,digest,receipt)
     SELECT project,'fixture','{}' FROM source`,
    [repository],
  );
}
