import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Client } from 'pg';
import { hasExecutionRevision } from '../../../../packages/coordination/src/index.js';
import { apiPlugin } from '../../src/index.js';
import { append, hostedDatabase, hostedFixture } from '../fixtures/hosted-platform.js';

export const suite = { owner: 'api-app', level: 'acceptance', tags: ['postgresql'] } as const;

const summary = 'Keep the accepted model';
const request = { input: 'Captured assessment input', options: {} };
const proposal = (baseline: string) => ({
  baseline,
  id: 'retained-batch',
  purpose: 'Refine activity checks',
  consequences: [],
  implementation: [],
  files: [
    {
      path: '.arc/architecture/components/service.yaml',
      before: null,
      content: 'Private exact draft',
    },
  ],
});

test(
  'the hosted gateway separates Architect history, context and replay from Plan',
  { skip: !hostedDatabase },
  async (t) => {
    const { token, platform, repository, root, database } = await hostedFixture(t, false, true);
    const headers = { authorization: 'Bearer ' + token };
    const scope = await platform.authenticate(
      new Request('http://arc.test/', { headers }),
      'platform',
    );
    assert.ok(scope);
    const project = await platform.context.catalog.add(scope.principal, { remote: repository });
    const { execution, plan } = await seedExecutions(repository, project.revision, root);
    await platform.context.use(apiPlugin(platform.authenticate));
    const address = 'http://arc.test/projects/' + project.id;
    const get = (path: string) => platform.context.api(new Request(address + path, { headers }));
    await verifyArchitectReads(get, execution);
    await verifyProposalRead(get, execution, project.revision);
    assert.equal((await get('/architect-executions/' + plan + '/events')).status, 409);
    assert.equal((await get('/plan-executions/' + execution + '/context')).status, 409);
    const delivered = await verifyRecoveredOutcome(get, repository, execution, project.revision);
    await verifyRevisionLookup(database, repository, project.revision, delivered);
  },
);

async function verifyRecoveredOutcome(
  get: (path: string) => Promise<Response>,
  repository: string,
  execution: string,
  revision: string,
) {
  const delivered = 'e'.repeat(40);
  const decision = { id: 'retained-batch', baseline: revision, action: 'approve' };
  const record = (sequence: number, run: number, observation: object) =>
    append(repository, execution, sequence, 'delivery', observation, run, 0);
  await record(6, 2, { architectureDecision: decision });
  await record(7, 2, { architectureDelivery: decision.id });
  await record(8, 2, { outcome: { kind: 'failed' } });
  await record(9, 3, { architectureExecution: { revision } });
  await record(10, 3, { outcome: { kind: 'merged', commit: delivered } });
  const response = await get('/architect-executions/' + execution + '/outcome');
  assert.equal(response.status, 200);
  const outcome = await response.json();
  assert.equal(outcome.outcome.commit, delivered);
  assert.equal(outcome.purpose, 'Refine activity checks');
  assert.deepEqual(outcome.proposal, { kind: 'architecture', id: decision.id, baseline: revision });
  assert.deepEqual(outcome.decision, decision);
  return delivered;
}

async function verifyRevisionLookup(
  database: Client,
  repository: string,
  revision: string,
  delivered: string,
) {
  assert.equal(await hasExecutionRevision(database, repository, 'architect', revision), true);
  assert.equal(await hasExecutionRevision(database, repository, 'architect', delivered), true);
  assert.equal(await hasExecutionRevision(database, repository, 'plan', delivered), false);
  assert.equal(
    await hasExecutionRevision(database, repository + '-other', 'architect', delivered),
    false,
  );
}

async function seedExecutions(repository: string, revision: string, root: string) {
  const execution = randomUUID();
  const plan = randomUUID();
  const artifact = join(root, 'architect-request.json');
  writeFileSync(artifact, JSON.stringify(request));
  const record = (sequence: number, message: string, observation: object) =>
    append(repository, execution, sequence, message, observation, 2);
  await append(repository, plan, 1, 'planning', { planningExecution: { revision } }, 1, 0);
  await record(2, 'assessing', { architectureExecution: { revision }, artifact });
  await record(3, 'model request', {
    nativeStarted: {
      activation: 'architect',
      request: artifact,
      component: 'designer',
      activity: 'assess',
    },
  });
  await record(4, 'assessed', {
    architectureAssessment: { summary, evidence: ['Recorded evidence'] },
  });
  await record(5, 'proposal retained', { architectureProposal: { proposal: proposal(revision) } });
  return { execution, plan };
}

async function verifyArchitectReads(get: (path: string) => Promise<Response>, execution: string) {
  const history = await get('/architect-executions');
  assert.equal(history.status, 200);
  assert.deepEqual(
    (await history.json()).entries.map((entry: { execution: string }) => entry.execution),
    [execution],
  );
  const detail = '/architect-executions/' + execution;
  assert.equal((await (await get(detail + '/outcome')).json()).summary, summary);
  const captured = await get(detail + '/context');
  assert.equal(captured.status, 200);
  const context = await captured.json();
  assert.equal(context.component, 'designer');
  assert.deepEqual(context.request, request);
  assert.equal((await (await get(detail + '/events')).json()).events.length, 4);
}

async function verifyProposalRead(
  get: (path: string) => Promise<Response>,
  execution: string,
  revision: string,
) {
  const path = '/architect-executions/' + execution;
  const timeline = await (await get(path + '/events')).text();
  assert.ok(timeline.includes('retained-batch'));
  assert.ok(!timeline.includes('Private exact draft'));
  const exact = await get(path + '/proposal?proposal=retained-batch');
  assert.equal(exact.status, 200);
  assert.deepEqual(await exact.json(), proposal(revision));
  assert.equal((await get(path + '/proposal?proposal=other')).status, 409);
}
