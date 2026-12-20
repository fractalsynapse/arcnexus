import assert from 'node:assert/strict';
import test from 'node:test';
import { capturedFindings } from '../../../../packages/coordination/src/index.js';
import { textDigest } from '../../../../packages/foundation/src/index.js';
import { append, hostedDatabase } from '../fixtures/hosted-platform.js';
import {
  approvedAssessment,
  batch,
  authoredProposal,
  citation,
  commit,
  findingsReader,
  historyGateway,
  improvementWriter,
} from '../fixtures/project-history.js';

export const suite = { owner: 'api-app', level: 'acceptance', tags: ['postgresql'] } as const;

test(
  'the project survey exposes attributable component evidence across REST and MCP',
  {
    skip: !hostedDatabase,
  },
  async (t) => {
    const { get, client, repository } = await historyGateway(t);
    await recordSurveyEvidence(repository);
    const response = await get('/survey?component=reviewer');
    assert.equal(response.status, 200);
    const survey = await response.json();
    assert.equal(survey.components.length, 1);
    const reviewer = survey.components[0];
    assert.equal(reviewer.component, 'reviewer');
    assert.equal(reviewer.handoffs, 1);
    assert.equal(reviewer.repairs, 1);
    assert.equal(reviewer.verification.failed, 1);
    assert.equal(reviewer.verification.elapsedMs, 35);
    assert.equal(reviewer.tokens.input.reported, 32);
    assert.equal(reviewer.cache.firstInference.utilization, 0.25);
    assert.equal(reviewer.cache.overall.utilization, 0.5);
    assert.equal(reviewer.transitions[0].conversation, 'assessment');
    assert.equal(reviewer.transitions[0].previousModel, 'luna');
    assert.deepEqual(reviewer.transitions[0].cache, reviewer.cache);
    assert.equal(reviewer.nativeElapsedMs, 55);
    assert.equal(reviewer.evidence.failedCheck.sequence, '103');
    const mcp = await client.callTool({
      name: 'survey_project_activity',
      arguments: { component: 'reviewer' },
    });
    assert.deepEqual(mcp.structuredContent, survey);
  },
);

test(
  'project survey separates expected failures and exposes the repair target through MCP',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, client, repository } = await historyGateway(t);
    const record = improvementWriter(repository);
    const reason = await recordSurveyChecks(record);
    const survey = await (await get('/survey?component=coordination')).json();
    const [row] = survey.components;
    assert.deepEqual(row.verification, {
      executed: 3,
      failed: 2,
      expectedFailures: 1,
      reused: 1,
      unavailable: 2,
      elapsedMs: 15,
    });
    assert.deepEqual(row.evidence.failedCheck, citation(2));
    assert.deepEqual(row.evidence.expectedFailure, citation(3));
    assert.deepEqual(row.evidence.repair, citation(8));
    assert.deepEqual(row.latestRepair, { reason, activity: 'testing' });
    assert.equal(row.repairs, 1);
    const mcp = await client.callTool({
      name: 'survey_project_activity',
      arguments: { component: 'coordination' },
    });
    assert.deepEqual(mcp.structuredContent, survey);
  },
);

async function recordSurveyChecks(record: ReturnType<typeof improvementWriter>) {
  const scope = { owner: 'coordination', activity: 'testing', expected: 'fail' };
  const check = { id: 'owner-tests', status: 1, durationMs: 5 };
  await record(1, { check, scope: { ...scope, expected: 'pass' } });
  await record(2, { check: { ...check, status: 0 }, scope });
  await record(3, { check, scope });
  await record(4, { check, scope, reusedFrom: 'previous' });
  await record(5, { check: { ...check, diagnostic: 'fixture missing' }, scope });
  await record(6, { check: { ...check, providerFailure: 'offline' }, scope });
  await record(7, { check: { ...check, status: 'not-applicable' }, scope });
  const reason = 'The fixture requires the predecessor even in ordinary CI.';
  await record(8, {
    activation: {
      owner: 'coordination',
      step: 'review',
      outcome: { kind: 'repair', activity: 'testing', reason },
    },
  });
  return reason;
}

async function recordSurveyEvidence(repository: string) {
  const record = (sequence: number, detail: object, remote = repository) =>
    append(remote, 'survey-execution', sequence, 'activity', detail, 101, 0);
  await recordTransition(record);
  await record(101, { projectRequest: { kind: 'research' } });
  await record(102, {
    nativeEvent: {
      activation: 'assessment-a',
      event: {
        type: 'turn.completed',
        usage: { input_tokens: 32, cached_input_tokens: 16 },
        firstInference: { inputTokens: 8, cachedInputTokens: 2 },
      },
    },
  });
  const verification = {
    check: { id: 'fixture', status: 1, durationMs: 35 },
    scope: { owner: 'reviewer' },
  };
  await record(103, verification);
  await record(104, { ...verification, reusedFrom: 'log' });
  await record(105, { nativeFinished: { activation: 'assessment-a', durationMs: 55 } });
  await record(106, { reviewerCitationRepair: { diagnostic: 'Wrong citation' } });
  const foreign = { ...verification, check: { id: 'foreign', status: 1, durationMs: 500 } };
  await record(107, foreign, repository + '-other');
}

test(
  'implementation findings leave guide attention until watched source or linked evidence changes',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, repository } = await historyGateway(t);
    const record = improvementWriter(repository);
    const read = findingsReader(get);
    const path = 'packages/execution/src/operations.ts';
    const decision = implementationFinding(path);
    await record(1, { check: { id: 'fixture', status: 1 } });
    await record(2, { architectureOptimization: decision });
    await record(3, { stewardProposals: [authoredProposal('old', 'missing-check', 'execution')] });
    assert.deepEqual(await read('?attention=guide'), { findings: [] });
    const retained = await read('?attention=implementation');
    assert.equal(retained.findings[0].status, 'open');
    assert.equal(retained.findings[0].implementation.finding.owner, 'execution');
    assert.deepEqual(
      capturedFindings(retained, { paths: [path], read: () => 'original' }, 'guide').findings,
      [],
    );
    const changed = capturedFindings(retained, { paths: [path], read: () => 'updated' }, 'guide');
    assert.deepEqual(changed.findings[0]?.implementation?.changedPaths, [path]);
    await record(4, { check: { id: 'fixture', status: 0 } });
    await record(5, {
      stewardProposals: [authoredProposal('new', 'missing-check', 'execution', '4')],
    });
    assert.deepEqual(
      (await read('?attention=guide')).findings[0].implementation.reopenedBy,
      citation(5),
    );
  },
);

function implementationFinding(path: string) {
  return {
    mode: 'general',
    revision: commit,
    componentCount: 2,
    coverage: [],
    implementationInputs: { 'missing-check': { [path]: textDigest('original') } },
    findings: [
      {
        key: 'missing-check',
        components: ['execution'],
        decision: 'implementation',
        owner: 'execution',
        reason: 'The runner lacks the required check',
        source: [{ path, quote: 'original' }],
        watchPaths: [path],
        revisit: { scenario: 'Repeat the same check', signal: 'New runner exit' },
      },
    ],
  };
}

test(
  'Reflection history selects a completed same-input assessment, excluding recent noncomparables',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, repository, client } = await historyGateway(t);
    const actor = comparisonActor;
    await recordComparable(repository, 20, actor, commit, 'planned');
    await recordComparable(repository, 25, actor, 'other-commit', 'planned');
    await recordComparable(repository, 30, { ...actor, model: 'other-model' }, commit, 'planned');
    await recordComparable(repository, 35, actor, commit, 'blocked');
    const input = { ...actor, revision: commit, before: '50', execution: 'current' };
    const response = await get('/comparable-assessment?' + new URLSearchParams(input));
    assert.equal(response.status, 200);
    const comparison = await response.json();
    assert.equal(comparison.assessment.execution, 'assessment-20');
    assert.equal(comparison.assessment.sequence, '22');
    assert.equal(comparison.effort.nativeElapsedMs, 42);
    assert.equal(comparison.effort.tokens.input.reported, null);
    const changed = await get(
      '/comparable-assessment?' +
        new URLSearchParams({ ...input, comparison: 'different-revision' }),
    );
    assert.equal(changed.status, 200);
    const previous = await changed.json();
    assert.equal(previous.assessment.execution, 'assessment-25');
    assert.equal(previous.assessment.revision, 'other-commit');
    const mcp = await client.callTool({ name: 'compare_project_assessment', arguments: input });
    assert.deepEqual(mcp.structuredContent, comparison);
  },
);

async function recordComparable(
  repository: string,
  start: number,
  actor: object,
  revision: string,
  kind: string,
) {
  const activation = 'assessment-' + start;
  const record = (offset: number, detail: object) =>
    append(repository, activation, start + offset, 'architecture', detail, start, 0);
  await record(0, { nativeStarted: { ...actor, activation } });
  await record(1, { nativeFinished: { activation, durationMs: 42 } });
  await record(2, {
    architectureOptimization: {
      mode: 'general',
      revision,
      componentCount: 3,
      coverage: [],
      findings: [],
    },
  });
  await record(3, { outcome: { kind } });
}

const comparisonActor = {
  component: 'architecture',
  activity: 'updating',
  profile: 'gpt-sol',
  model: 'gpt-6.2-sol',
  reasoning: 'medium',
};

test(
  'an unchanged capture needs no source reads to suppress classified findings',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, repository } = await historyGateway(t);
    const path = 'recorded.ts';
    await improvementWriter(repository)(1, {
      architectureOptimization: implementationFinding(path),
    });
    const retained = await findingsReader(get)();
    const source = {
      revision: commit,
      paths: [path],
      read: () => assert.fail('unchanged source reread'),
    };
    assert.deepEqual(capturedFindings(retained, source, 'guide').findings, []);
    const deleted = { ...source, revision: 'changed', paths: [] };
    assert.deepEqual(
      capturedFindings(retained, deleted, 'guide').findings[0]?.implementation?.changedPaths,
      [path],
    );
  },
);

test(
  'a later explicit guide decision supersedes the historical implementation classification',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, repository } = await historyGateway(t);
    const record = improvementWriter(repository);
    const prior = implementationFinding('recorded.ts');
    await record(1, { architectureOptimization: prior });
    const reason = 'An existing operation now makes a guide correction possible';
    const reopened = { key: 'missing-check', components: ['execution'], decision: 'open', reason };
    await record(2, { architectureOptimization: { ...prior, findings: [reopened] } });
    const read = findingsReader(get);
    const active = (await read('?attention=guide')).findings;
    assert.equal(active.length, 1);
    assert.equal(active[0].latestDecision.finding.reason, reason);
    assert.equal(active[0].summary, reason);
    assert.deepEqual((await read('?attention=implementation')).findings, []);
  },
);

test(
  'one activity survey distinguishes assessment from Reflection and its corrections',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, client, repository } = await historyGateway(t);
    await recordSurveyEvidence(repository);
    const record = (id: number, detail: object) =>
      append(repository, 'survey-execution', id, 'activity', detail, 101, 0);
    await record(108, {
      nativeStarted: { component: 'reviewer', activity: 'reflection', activation: 'reflection-a' },
    });
    await record(109, { nativeFinished: { activation: 'reflection-a', durationMs: 12 } });
    await record(110, { reflectionRepair: { activation: 'assessment-a', rejected: [{}] } });
    const args = { component: 'reviewer', groupBy: 'activity' };
    const response = await get('/survey?component=reviewer&groupBy=activity');
    assert.equal(response.status, 200);
    const result = await response.json();
    const rows = result.components.map(
      (r: { activity: string | null; nativeElapsedMs: number | null; repairs: number }) => [
        r.activity,
        r.nativeElapsedMs,
        r.repairs,
      ],
    );
    assert.deepEqual(rows, [
      ['assessment', 55, 1],
      [null, null, 0],
      ['reflection', 12, 1],
    ]);
    const mcp = await client.callTool({ name: 'survey_project_activity', arguments: args });
    assert.deepEqual(mcp.structuredContent, result);
  },
);

async function recordTransition(record: (id: number, detail: object) => Promise<unknown>) {
  await record(99, {
    nativeStarted: {
      conversation: 'assessment',
      model: 'sol',
      component: 'reviewer',
      activity: 'assessment',
      activation: 'assessment-a',
    },
  });
  await record(100, {
    nativeEvent: {
      activation: 'assessment-a',
      event: { type: 'thread.model', ordinal: 2, previousModel: 'luna', model: 'sol' },
    },
  });
}

test(
  'a revision retires draft edits without erasing independent findings',
  { skip: !hostedDatabase },
  async (t) => {
    const { get, repository } = await historyGateway(t);
    const read = findingsReader(get);
    const record = improvementWriter(repository);
    await record(1, { architectureOptimization: withdrawnDraft() });
    await record(2, { architectureDecision: { id: 'draft', action: 'revise' } });
    await record(3, approvedAssessment());
    await record(4, {
      architectureDecision: { id: batch, action: 'approve' },
      architectureDelivery: batch,
    });
    await record(5, { outcome: { kind: 'merged', commit } });
    const { findings } = await read('?status=unresolved');
    assert.deepEqual(
      findings.map(({ key, status }: { key: string; status: string }) => [key, status]),
      [
        ['repeated-check', 'awaiting-effect'],
        ['separate', 'open'],
      ],
    );
  },
);

function withdrawnDraft() {
  const draft = approvedAssessment().architectureOptimization;
  draft.proposal.id = 'draft';
  draft.findings[0]!.key = 'old-key';
  draft.findings[0]!.relatedKeys = ['old-alias'];
  const open = {
    key: 'separate',
    decision: 'open',
    components: ['reviewer'],
    reason: 'Independent gap',
  };
  const initial = [...draft.findings, open];
  return { ...draft, findings: initial };
}
