import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Client as Postgres } from 'pg';
import { hostedProjectCoordination, Journal } from '../../../../packages/coordination/src/index.js';
import { append, hostedDatabase } from '../fixtures/hosted-platform.js';
import {
  approvedAssessment,
  authoredProposal,
  batch,
  citation,
  commit,
  findingsReader,
  historyGateway,
  improvementExecution,
  improvementWriter,
  type FindingReader,
  type Read,
  type RecordImprovement,
} from '../fixtures/project-history.js';

export const suite = { owner: 'api-app', level: 'acceptance', tags: ['postgresql'] } as const;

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
    await verifyImprovementMetrics(readArchitectMetrics, get);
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

async function verifyImprovementMetrics(readArchitectMetrics: Read, get: Read) {
  const metrics = await readArchitectMetrics(improvementExecution);
  assert.equal(metrics.status, 200);
  const { optimization, usage, scorecard } = await metrics.json();
  assert.equal(scorecard?.version, 1);
  assert.equal(scorecard.assessment.decisions, 1);
  assert.equal(scorecard.delivery.verifiedFiles, null);
  assert.equal(scorecard.updating.uncachedInput, null);
  const history = await get('/scorecard?execution=' + improvementExecution);
  assert.equal(history.status, 200);
  assert.deepEqual(await history.json(), scorecard);
  assert.deepEqual(
    [
      optimization.componentsAssessed,
      optimization.componentsCited,
      optimization.landedFindings,
      optimization.projectComponents,
      optimization.independentFindings,
      optimization.addressedFindings,
      optimization.proposedGuideFiles,
      optimization.landedGuideFiles,
    ],
    [1, 0, 1, 3, 1, 1, 1, 1],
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

async function storeArtifacts(repository: string) {
  const coordination = hostedProjectCoordination({
    project: repository,
    worker: 'fixture-evidence-writer',
    connectionString: hostedDatabase!,
  });
  const writer = coordination.admit(repository, 'Retain the complete check log');
  assert.ok(writer instanceof Journal);
  const reference = '/worker-no-longer-present/fixture-check.log';
  const registration = writer.record({ artifact: reference });
  const largeReference = '/worker-no-longer-present/retained-transcript.log';
  const largeRegistration = writer.record({ artifact: largeReference });
  const large = Buffer.from(
    Array.from({ length: 100_000 }, (_, index) =>
      createHash('sha256').update(String(index)).digest('hex'),
    ).join(' ') + ' checkpoint proof at the end',
  );
  await captureArtifact(writer, [
    [reference, Buffer.from('postgres checkpoint proof')],
    [largeReference, large],
  ]);
  return { writer, registration, largeRegistration, large };
}

async function verifyStoredArtifact(get: Read, repository: string) {
  const { writer, registration, largeRegistration, large } = await storeArtifacts(repository);
  const read = await get('/artifacts/' + registration.sequence + '?execution=' + writer.taskID);
  assert.equal(read.status, 200);
  const data = await read.json();
  assert.equal(Buffer.from(data.base64, 'base64').toString(), 'postgres checkpoint proof');
  const found = await get('/search?kind=artifact&query=checkpoint');
  assert.equal(found.status, 200);
  const contentMatches = (await found.clone().json()).entries;
  assert.equal(contentMatches[1].matchedBy, 'content');
  assert.equal(contentMatches[1].digest, data.digest);
  assert.deepEqual(
    (await found.json()).entries.map(({ sequence }: { sequence: string }) => sequence),
    [largeRegistration.sequence, registration.sequence],
  );
  const named = await get('/search?kind=artifact&query=TRANSCRIPT.LOG');
  assert.equal(named.status, 200);
  assert.equal((await named.clone().json()).entries[0].matchedBy, 'name');
  assert.equal((await named.json()).entries[0]?.sequence, largeRegistration.sequence);
  const original = await get(
    '/artifacts/' + largeRegistration.sequence + '?execution=' + writer.taskID,
  );
  assert.equal(original.status, 200);
  assert.deepEqual(Buffer.from((await original.json()).base64, 'base64'), large);
}

async function captureArtifact(writer: Journal, entries: readonly (readonly [string, Buffer])[]) {
  try {
    for (const [reference, contents] of entries) writer.retainArtifact(reference, contents);
    const catalog = (await writer.projectHistory?.('catalog', {})) as { types: { kind: string }[] };
    assert.ok(catalog.types.some(({ kind }) => kind === 'artifact'));
    writer.finish({ kind: 'satisfied' });
  } finally {
    writer.close();
  }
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

async function admitHistory(database: Postgres, repository: string) {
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

async function recordReceipt(
  database: Postgres,
  repository: string,
  principal: string,
  execution: string,
  revision: string,
) {
  const id = randomUUID();
  await admitHistory(database, repository);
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

test(
  'a related open finding keeps its own decision when the guide lands',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, client, repository } = await historyGateway(t);
    const read = findingsReader(get);
    const record = improvementWriter(repository);
    await recordRelatedDecisions(record);
    const outstanding = await read('?key=missing-handoff');
    assert.equal(outstanding.findings[0].status, 'open');
    assert.equal(outstanding.findings[0].landing, undefined);
    assert.equal(outstanding.findings[0].latestReview, undefined);
    const landed = (await read('?key=repeat-check-alias')).findings[0];
    assert.equal(landed.key, 'repeated-check');
    assert.equal(landed.status, 'awaiting-effect');
    const mcp = await client.callTool({
      name: 'list_project_findings',
      arguments: { key: 'missing-handoff' },
    });
    assert.deepEqual(mcp.structuredContent, outstanding);
  },
);

async function recordRelatedDecisions(record: RecordImprovement) {
  const assessment = approvedAssessment();
  const { architectureOptimization: report } = assessment;
  const open = {
    key: 'missing-handoff',
    components: ['execution'],
    decision: 'open',
    reason: 'A separate amendment is pending',
    relatedKeys: ['repeated-check', 'repeat-check-alias'],
  };
  await record(1, {
    ...assessment,
    architectureOptimization: { ...report, findings: [...report.findings, open] },
  });
  await record(2, {
    architectureDelivery: batch,
    architectureDecision: { id: batch, action: 'approve' },
  });
  await record(3, { outcome: { kind: 'merged', commit } });
}

test(
  'Architect records its scorecard before any reader and exposes it through Host and MCP',
  { skip: !hostedDatabase },
  async (t) => {
    const { repository, client, database } = await historyGateway(t);
    await admitHistory(database, repository);
    const store = hostedProjectCoordination({
      project: repository,
      worker: 'scorecard-writer',
      connectionString: hostedDatabase!,
    });
    const writer = store.admit(repository, 'Architecture scorecard');
    assert(writer instanceof Journal);
    t.after(() => writer.close());
    writer.record(approvedAssessment());
    const { observation } = writer.finish({
      kind: 'blocked',
      reason: 'Review architecture proposal.',
    });
    const { architectureScorecard: card } = observation as {
      architectureScorecard?: { reviewPending: boolean };
    };
    assert.equal(card?.reviewPending, true);
    const input = { execution: writer.taskID };
    assert.deepEqual(await writer.projectHistory?.('scorecard', input), card);
    const result = await client.callTool({ name: 'read_architect_scorecard', arguments: input });
    assert.deepEqual(result.structuredContent, card);
  },
);

test(
  'history links supplier outcomes and the original activity across a restart',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, client, repository } = await historyGateway(t);
    await recordHandoff(repository);
    const search = historySearch(get, client);
    const entries = await search({ kind: 'handoff' });
    assert.deepEqual(
      entries.map((entry: { sequence: string }) => entry.sequence),
      ['8', '6', '5', '3', '2'],
    );
    assert.match(entries[1].summary, /database.*review.*completed/);
    assert.match(entries[2].summary, /database.*review.*repair/);
    assert.match(entries[0].summary, /coordination.*testing.*completed/);
    assert.deepEqual(
      await search({ kind: 'handoff', execution: 'paired', after: '5', through: '7' }),
      [entries[1]],
    );
    const original = await get('/observations/' + entries[1].sequence + '?execution=paired');
    assert.equal((await original.json()).observation.activation.owner, 'database');
    const [check] = await search({ kind: 'check', query: 'coordination', execution: 'paired' });
    assert.match(check.summary, /coordination.*implementation.*owner-tests.*0/);
  },
);

test(
  'handoff search exposes both sides of a supplier plan change',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, client, repository } = await historyGateway(t);
    const producer = { id: 'caller', owner: 'coordination' };
    const supplier = { id: 'schema', owner: 'database' };
    const plan = (milestones: (typeof producer)[]) => ({ plan: { milestones } });
    const before = plan([producer, supplier]);
    const after = plan([supplier, { ...supplier, id: 'reply' }, producer]);
    await append(repository, 'paired', 1, 'before', before, 1, 0);
    await append(repository, 'other', 2, 'unrelated', before, 2, 0);
    await append(repository, 'paired', 3, 'request', {
      projectRequest: { kind: 'supplier', owner: 'database', milestone: 'reply' },
    });
    await append(repository, 'paired', 4, 'after', after, 3, 0);
    const search = historySearch(get, client);
    const entries = await search({ kind: 'handoff' });
    assert.match(entries[0].summary, /database\/schema database\/reply coordination\/caller/);
    assert.deepEqual(await search({ kind: 'handoff', query: 'reply', after: '3' }), [entries[0]]);
    assert.deepEqual(
      entries.map((entry: { sequence: string }) => entry.sequence),
      ['4', '3', '1'],
    );
    for (const [index, expected] of [
      [0, after],
      [2, before],
    ] as const) {
      const response = await get('/observations/' + entries[index].sequence + '?execution=paired');
      assert.deepEqual((await response.json()).observation.plan, expected.plan);
    }
  },
);

/** Compare both public transports for the same project history query. */
function historySearch(get: Read, client: Client) {
  return async (args: Record<string, string>) => {
    const data = await (await get('/search?' + new URLSearchParams(args))).json();
    const result = await client.callTool({ name: 'search_project_history', arguments: args });
    assert.deepEqual(result.structuredContent, data);
    return data.entries;
  };
}

async function recordHandoff(repository: string) {
  const producer = { owner: 'coordination', milestone: 'source', step: 'testing' };
  const supplier = { owner: 'database', milestone: 'schema' };
  const request = { kind: 'supplier', ...supplier };
  const record = (seq: number, detail: object, run = 1, execution = 'paired') =>
    append(repository, execution, seq, 'handoff', detail, run, 0);
  const activity = (
    seq: number,
    actor: typeof producer,
    kind: string,
    run = 1,
    execution = 'paired',
  ) => record(seq, { activation: { ...actor, outcome: { kind } } }, run, execution);
  const review = { ...supplier, step: 'review' };
  await activity(1, review, 'completed');
  await record(2, { projectRequest: request });
  await record(3, { activation: { ...producer, outcome: request } });
  await activity(4, { ...review, milestone: 'unrelated' }, 'completed');
  await activity(5, review, 'repair');
  await activity(6, review, 'completed', 2);
  await activity(7, review, 'completed', 3, 'other');
  await activity(8, producer, 'completed', 2);
  await activity(9, { ...producer, step: 'implementation' }, 'completed', 2);
  const scope = { owner: producer.owner, activity: 'implementation' };
  await record(10, { check: { id: 'owner-tests', status: 0 }, scope }, 2);
}
