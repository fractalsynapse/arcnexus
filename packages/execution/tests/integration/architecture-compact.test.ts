import assert from 'node:assert/strict';
import test from 'node:test';
import { AssessmentFixture } from '../fixtures/assessment.js';
import type { HostTask } from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

function compact(fixture: AssessmentFixture) {
  const { purpose, consequences, baseline } = fixture.proposal;
  const before = '| SERVICE-1 | Original requirement |';
  const edit = {
    component: 'architecture',
    path: 'contract.md',
    before,
    after: before + '\n| SERVICE-2 | New requirement |',
  };
  return {
    kind: 'proposal',
    purpose,
    consequences,
    baseline,
    fixes: [
      {
        key: 'service',
        assessment: 'Missing service invariant',
        test: 'Exercise both invariants',
        edits: [edit],
      },
    ],
  };
}

test('compact fixes reach the same exact approval and retain grounded report evidence', async (t) => {
  const fixture = new AssessmentFixture(t);
  const { parent } = fixture;
  const source = [{ path: 'contract.md', quote: 'SERVICE-1' }];
  const coverage = [{ component: 'architecture', assessment: 'Original evidence', source }];
  const reply = { ...compact(fixture), optimization: { coverage, findings: [] } };
  t.mock.method(parent, 'activate', async () => reply);
  parent.ask = async () => 'approve';
  const result = await fixture.assess();
  assert(result.kind === 'approved');
  assert.deepEqual(result.proposal, fixture.proposal);
  const record = parent
    .observations<{ architectureOptimization?: unknown }>()
    .find((e) => e.architectureOptimization);
  assert.partialDeepStrictEqual(record?.architectureOptimization, {
    coverage: [
      {
        component: 'architecture',
        assessment: 'Original evidence\nMissing service invariant',
        source: [...source, { path: 'contract.md', quote: reply.fixes[0]!.edits[0]!.before }],
      },
    ],
    findings: [
      { key: 'service', decision: 'address', paths: ['contract.md'], components: ['architecture'] },
    ],
  });
  parent.cleanup();
});

test('an invalid compact anchor is repaired on the original reply before approval', async (t) => {
  const fixture = new AssessmentFixture(t);
  const { parent } = fixture;
  const reply = compact(fixture);
  const before = reply.fixes[0]!.edits[0]!.before;
  reply.fixes[0]!.edits[0]!.before = 'absent';
  let attempts = 0;
  t.mock.method(parent, 'activate', async (...[, , input]: Parameters<HostTask['activate']>) => {
    if (!attempts++) return reply;
    assert.deepEqual((input.assignment as { previousResponse: unknown }).previousResponse, reply);
    return {
      kind: 'correction',
      replacements: [{ path: ['fixes', 0, 'edits', 0, 'before'], value: before }],
    };
  });
  parent.ask = async () => 'approve';
  const result = await fixture.assess();
  assert(result.kind === 'approved');
  assert.equal(attempts, 2);
  assert.equal(result.proposal.id, fixture.proposal.id);
  parent.cleanup();
});

test('compact fixes cannot override explicit changes or bypass component validation', async (t) => {
  const fixture = new AssessmentFixture(t);
  const { parent } = fixture;
  const invalid = compact(fixture);
  invalid.fixes[0]!.edits[0]!.component = 'unknown-owner';
  const valid = compact(fixture);
  const source = [{ path: 'contract.md', quote: 'the Original requirement' }];
  const coverage = [{ component: 'architecture', assessment: 'Check wording', source }];
  const extra = { ...valid, optimization: { coverage, findings: [] } };
  const responses = [{ ...valid, changes: [] }, invalid, extra, valid];
  let attempts = 0;
  t.mock.method(parent, 'activate', async (...[, , input]: Parameters<HostTask['activate']>) => {
    if (attempts) {
      const { previousResponse, responseRepair } = input.assignment as {
        previousResponse: unknown;
        responseRepair: string;
      };
      if (attempts === 3) assert.match(responseRepair, /coverage\[0\]: Citation excerpt/);
      assert.deepEqual(previousResponse, responses[attempts - 1]);
    }
    return responses[attempts++];
  });
  parent.ask = async () => 'approve';
  const result = await fixture.assess();
  assert(result.kind === 'approved');
  assert.equal(attempts, responses.length);
  assert.equal(result.proposal.id, fixture.proposal.id);
  parent.cleanup();
});

test('Architect distinguishes surveyed bindings, supported retention and unassessed areas', async (t) => {
  const fixture = new AssessmentFixture(t);
  fixture.requireReport();
  const { parent } = fixture;
  const answer = fixture.noChange();
  const coverage = [
    { component: 'architecture', assessment: answer.summary, source: answer.evidence },
  ];
  let survey: unknown;
  t.mock.method(parent, 'activate', async (...[, , input]: Parameters<HostTask['activate']>) => {
    survey = (input as { assignment: { survey: unknown } }).assignment.survey;
    return { ...answer, optimization: { coverage, findings: [] } };
  });
  const result = await fixture.assess();
  assert.equal(result.kind, 'no-change');
  assert.ok(survey, 'Missing captured binding survey');
  const report = parent
    .observations<{ architectureOptimization?: { dispositions: Record<string, string[]> } }>()
    .find((e) => e.architectureOptimization)?.architectureOptimization;
  assert.ok(report);
  assert.deepEqual(report.dispositions.architecture, ['retain']);
  assert.deepEqual(
    Object.keys(report.dispositions).sort(),
    Object.keys(parent.capture.components).sort(),
  );
  parent.cleanup();
});
