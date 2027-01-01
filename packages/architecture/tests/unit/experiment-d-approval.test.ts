import assert from 'node:assert/strict';
import test from 'node:test';
import { validateExperimentDApproval } from '../../src/catalog.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const valid = {
  paths: ['.arc/architecture/contracts/a.md'],
  baseline: '58d1237a3121a082023b6b14f831bc4dba73d356',
  digests: { '.arc/architecture/contracts/a.md': 'a'.repeat(64) },
  architect: 'architect-1',
  approval: 'issue-880',
};

test('accepts a complete pre-approval record', () => {
  assert.doesNotThrow(() => validateExperimentDApproval(valid));
});
test('rejects missing baseline, digest and approval identity', () => {
  assert.throws(() => validateExperimentDApproval({ ...valid, baseline: '' }), /baseline/);
  assert.throws(() => validateExperimentDApproval({ ...valid, digests: {} }), /digests/);
  assert.throws(
    () => validateExperimentDApproval({ ...valid, approval: ' ' }),
    /approval reference/,
  );
});

const recordYaml = `id: 092ecb3e-0782-4afd-80d4-1b03ff1fab83
remote: https://github.com/fractalsynapse/arcnexus.git
contractRegistry: .arc/architecture/contracts
planTemplate: .arc/architecture/plan-template.md
director: { component: architecture, activity: review }
council: []
experimentDApproval:
  paths: [.arc/architecture/contracts/a.md]
  baseline: 58d1237a3121a082023b6b14f831bc4dba73d356
  digests:
    .arc/architecture/contracts/a.md: ${'a'.repeat(64)}
  architect: architect-1
  approval: issue-880
scriptAuthorship:
  owner: architecture
  paths: [.arc/architecture/scripts/check.sh]
`;

test('captures Experiment D approval and script authorship through project parsing', async () => {
  const { readProjectIdentity } = await import('../../src/catalog.js');
  const project = readProjectIdentity(
    { read: () => recordYaml },
    'https://github.com/fractalsynapse/arcnexus.git',
  );
  assert.equal(project.experimentDApproval?.approval, 'issue-880');
  assert.deepEqual(project.scriptAuthorship?.paths, ['.arc/architecture/scripts/check.sh']);
});

test('rejects malformed Experiment D approval records during capture', () => {
  const broken = recordYaml.replace('approval: issue-880', 'approval: ""');
  assert.throws(
    () =>
      validateExperimentDApproval({
        paths: ['.arc/architecture/contracts/a.md'],
        baseline: '58d1237a3121a082023b6b14f831bc4dba73d356',
        digests: { '.arc/architecture/contracts/a.md': 'a'.repeat(64) },
        architect: 'architect-1',
        approval: '',
      }),
    /approval reference/,
  );
  assert.ok(broken.includes('approval: ""'));
});
