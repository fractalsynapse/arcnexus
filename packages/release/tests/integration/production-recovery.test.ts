import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Workflow } from '../../../workflow/src/index.js';
import { ProductionFixture, readiness } from '../fixtures/production.js';

export const suite = { owner: 'release', level: 'integration', tags: ['regression'] } as const;
const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };

function assertRetryEvidence(evidence: readonly string[]) {
  const logs = evidence.filter((path) => path.endsWith('production-command.log'));
  assert.equal(
    new Set(logs.filter((path) => readFileSync(path, 'utf8').includes('failing'))).size,
    2,
  );
}

test(
  'RE-21: a failed release retains one incident until a separately authorized correction passes',
  native,
  async (t) => {
    const fixture = new ProductionFixture(t, true);
    const failing = await fixture.observe('first');
    assert(failing.kind === 'blocked' && failing.incident?.task);
    assert.match(failing.reason, /health/);
    assert.deepEqual(
      failing.incident.checks.map(({ id }) => id),
      [readiness, 'health'],
    );
    const repeated = await fixture.retry('first');
    assert(repeated.kind === 'blocked' && repeated.incident);
    assert.deepEqual(repeated.incident, failing.incident);
    assertRetryEvidence(repeated.evidence);
    assert.equal(fixture.admissions.length, 1);
    assert.deepEqual(fixture.priorities, ['production-outage']);
    assert(fixture.admissions[0]?.includes(fixture.goal));
    assert.match(fixture.admissions[0] ?? '', /Production outage/);

    const unrelated = await fixture.observe('unrelated');
    assert(unrelated.kind === 'blocked');
    assert.match(unrelated.reason, /unresolved/);
    const corrective = await fixture.observe('corrective');
    assert(corrective.kind === 'delivered');
    assert.deepEqual(corrective.recovered, [failing.incident.id]);
    const retained = await fixture.retry('first');
    assert(retained.kind === 'blocked' && retained.incident);
    assert.equal(retained.incident.recoveredBy, 'corrective');
    assert.equal(fixture.admissions.length, 1);
  },
);

test('RE-20: a staging revision or unrelated live evidence cannot verify production', async (t) => {
  const fixture = new ProductionFixture(t);
  const early = await fixture.retry('unrelated');
  assert(early.kind === 'blocked');
  assert.match(early.reason, /No retained production observation/);
  const before = fixture.change('unrelated', (source) => ({
    ...source,
    requiredTag: 'fixture-tag',
    tag: { name: 'fixture-tag', commit: fixture.authority, evidence: 'staging-tag' },
    deliverables: source.deliverables.map((deliverable) => ({
      ...deliverable,
      commit: fixture.authority,
    })),
  }));
  const unknown = await fixture.observe('unrelated');
  assert(unknown.kind === 'blocked' && !unknown.incident);
  assert.match(unknown.reason, /production tag/);
  fixture.change('unrelated', () => ({
    ...before,
    requiredTag: 'fixture-tag',
    tag: { name: 'fixture-tag', commit: before.commit, evidence: 'production-tag' },
  }));
  const blocked = await fixture.retry('unrelated');
  assert(blocked.kind === 'blocked' && !blocked.incident);
  assert.match(blocked.reason, /captured production source check policy is missing/);
  assert.doesNotMatch(blocked.reason, /production tag/);
  assert.equal(fixture.admissions.length, 0);
});

test(
  'RE-20: passing source checks cannot verify an undeclared artifact from another commit',
  native,
  async (t) => {
    const fixture = new ProductionFixture(t, true);
    fixture.change('unrelated', (source) => ({
      ...source,
      requiredDeliverables: [],
      deliverables: source.deliverables.map((item) => ({
        ...item,
        commit: fixture.authority,
        evidence: '',
      })),
    }));
    const result = await fixture.observe('unrelated');
    assert(result.kind === 'blocked' && !result.incident);
    assert.match(result.reason, /no matching publication evidence for the landed commit/);
    assert.match(
      result.reason,
      /Applicable live checks are unavailable for observed production deliverable web/,
    );
    assert(
      result.evidence.some(
        (path) =>
          path.endsWith('production-command.log') && readFileSync(path, 'utf8').includes('passing'),
      ),
    );
  },
);

test('RE-21: restart admits the recorded incident before polling unavailable production facts', async (t) => {
  const fixture = new ProductionFixture(t);
  const interruption = t.mock.method(Workflow.prototype, 'run', async () => {
    throw new Error('Interrupted before child admission');
  });
  await assert.rejects(fixture.observe('first'), /Interrupted before child admission/);
  assert.equal(fixture.admissions.length, 0);
  interruption.mock.restore();
  fixture.forgetReadback('first');
  const restored = await fixture.retry('first');
  assert(restored.kind === 'blocked' && restored.incident?.task);
  assert.match(restored.reason, /production evidence are unavailable/);
  assert.equal(fixture.admissions.length, 1);
  assert.deepEqual(
    restored.incident.checks.map(({ id }) => id),
    ['health'],
  );
});

test(
  'RE-21: explicit Retry resumes the same incident child after a recorded activity failure',
  native,
  async (t) => {
    const fixture = new ProductionFixture(t, true);
    fixture.failNextDirection('The admitted Director stopped during the incident.');
    const failed = await fixture.observe('first');
    assert(failed.kind === 'blocked' && failed.incident?.task);
    assert.equal(fixture.admissions.length, 1);

    const observed = await fixture.observe('first');
    assert(observed.kind === 'blocked' && observed.incident?.task);
    assert.equal(observed.incident.task, failed.incident.task);
    assert.equal(fixture.admissions.length, 1);

    const retried = await fixture.retry('first');
    assert(retried.kind === 'blocked' && retried.incident);
    assert.deepEqual(retried.incident, failed.incident);
    assert.deepEqual(fixture.admissions, [fixture.admissions[0], fixture.admissions[0]]);
  },
);

test(
  'RE-21: native source checks run on the separately observed main commits',
  native,
  async (t) => {
    const fixture = new ProductionFixture(t, true);
    const failed = await fixture.observe('first');
    assert(failed.kind === 'blocked' && failed.incident);
    assert(failed.reason.includes('Production checks failed: ' + readiness + ' for'));
    assert(
      failed.evidence.some(
        (path) =>
          path.endsWith('production-command.log') && readFileSync(path, 'utf8').includes('failing'),
      ),
    );
    const passed = await fixture.observe('corrective');
    assert(passed.kind === 'delivered');
    assert(
      passed.evidence.some(
        (path) =>
          path.endsWith('production-command.log') && readFileSync(path, 'utf8').includes('passing'),
      ),
    );
    assert.deepEqual(passed.recovered, [failed.incident.id]);
  },
);
