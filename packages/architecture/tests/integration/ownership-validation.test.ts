import assert from 'node:assert/strict';
import test from 'node:test';
import { commit } from '../fixtures/activity.js';
import { queryRepository, validateCapture, Architecture, openProject } from '../../src/index.js';
import { OwnershipProject, collisionPaths, uncoveredPaths } from './ownership-project.js';

export const suite = { owner: 'architecture', level: 'integration', tags: ['regression'] } as const;

/** Read the caller-visible refusal while rejecting success and non-ownership setup errors. */
function ownershipDiagnostic(project: OwnershipProject): string {
  let diagnostic: string | undefined;
  assert.throws(
    () => project.capture,
    (error: unknown) => {
      assert.ok(error instanceof Error);
      diagnostic = error.message;
      assert.match(diagnostic, /Architecture ownership/);
      return true;
    },
  );
  assert.ok(diagnostic);
  return diagnostic;
}

/** Check independent expected paths and owner identities without prescribing error punctuation. */
function assertComplete(diagnostic: string, paths: readonly string[], owners: readonly string[]) {
  for (const path of paths)
    assert.ok(diagnostic.includes(path), `Missing path ${path}: ${diagnostic}`);
  for (const id of owners)
    assert.match(diagnostic, new RegExp(`\\b${id}\\b`), `Missing owner ${id}: ${diagnostic}`);
}

test('ARC-3: uniquely owned committed inventory passes the complete public validator', (t) => {
  const { capture } = new OwnershipProject(t, 'unique');
  const before = JSON.stringify(capture);
  assert.doesNotThrow(() => validateCapture(capture));
  assert.doesNotThrow(() => validateCapture(capture));
  assert.equal(JSON.stringify(capture), before);
});

test('ARC-30 production commands must resolve at capture', (t) => {
  const project = new OwnershipProject(t);
  const { capture } = project;
  project.yaml('.arc/architecture/project.yaml', {
    ...capture.project,
    checks: { ...capture.project.checks, production: ['undeclared'] },
  });
  assert.throws(
    () => new Architecture().capture(project.root, commit(project)),
    /checks\.production.*undeclared/,
  );
});

for (const scenario of ['uncovered', 'collisions', 'mixed'] as const) {
  test(
    'ARC-3 ARC-4 ARC-7 ARC-16 reject ' + scenario + ' without altering the captured tree',
    (t) => {
      const project = new OwnershipProject(t, scenario);
      const before = openProject(project.root);
      const first = ownershipDiagnostic(project);
      if (scenario !== 'collisions') {
        assertComplete(first, uncoveredPaths, []);
        assert.match(first, /unowned/);
      }
      if (scenario !== 'uncovered') {
        assert.match(first, /collision/);
        for (const path of collisionPaths)
          assertComplete(
            first.split('\n').find((line) => line.includes(path)) ?? '',
            [path],
            ['alpha', 'beta', 'zeta'],
          );
      }
      assert.equal(ownershipDiagnostic(project), first);
      assert.equal(JSON.stringify(openProject(project.root)), JSON.stringify(before));
      assert.ok(Object.isFrozen(before.paths));
    },
  );
}

test('ARC-20 rejects unavailable explicit Architect mappings', (t) => {
  const { capture } = new OwnershipProject(t, 'unique');
  const architect = { ...capture.project.director, selections: { survey: 'absent' } };
  assert.throws(
    () => validateCapture({ ...capture, project: { ...capture.project, architect } }),
    /zeta\/absent/,
  );
});

test('ARC-20 rejects a missing feedback activity before admission', (t) => {
  const { capture } = new OwnershipProject(t, 'unique');
  const architect = { ...capture.project.director, feedbackActivity: 'absent' };
  assert.throws(
    () => validateCapture({ ...capture, project: { ...capture.project, architect } }),
    /zeta\/absent/,
  );
});

test('prospective role edits expose all consumers and displaced text without changing authority', (t) => {
  const { capture: original } = new OwnershipProject(t);
  const capture = {
    ...original,
    project: { ...original.project, architect: { component: 'zeta', activity: 'testing' } },
  };
  const path = '.arc/architecture/roles/steward.yaml';
  const before = 'Inspect the project.';
  const after = 'Inspect the approved project.';
  const preview = queryRepository(capture, { impact: [{ path, before, after }] });
  assert('affected' in preview && preview.affected && typeof preview.affected === 'object');
  assert.deepEqual(Object.keys(preview.affected).sort(), [
    'alpha/testing',
    'beta/maintenance',
    'zeta/testing',
  ]);
  assert.match(JSON.stringify(preview), /Inspect the project\./);
  assert.match(JSON.stringify(preview), /Inspect the approved project\./);
  assert.equal(capture.roles.steward?.purpose, before);
  assert.throws(() =>
    queryRepository(capture, { impact: [{ path, before: 'missing text', after }] }),
  );
});
test('binding audit compares declared grants with requested capabilities', (t) => {
  const { capture } = new OwnershipProject(t);
  const answer = queryRepository(capture, {
    bindings: { component: 'beta', commands: ['cat', 'absent'] },
  });
  assert.partialDeepStrictEqual(answer, {
    bindings: [{ activity: 'maintenance', missing: ['absent'] }],
  });
});
