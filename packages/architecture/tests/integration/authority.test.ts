import assert from 'node:assert/strict';
import test from 'node:test';
import { root, mapping, prepare, commit } from '../fixtures/activity.js';
import { Architecture } from '../../src/index.js';
import { OwnershipProject } from './ownership-project.js';

export const suite = { owner: 'architecture', level: 'integration', tags: ['regression'] } as const;

const architecture = new Architecture();

test('ARC-13 and ARC-25 bind inspection to the exact authority commit across candidate changes', (t) => {
  const project = new OwnershipProject(t);
  const revision = prepare(project);
  project.write('contracts/project.md', 'changed');
  const changed = commit(project);
  const capture = architecture.captureAuthority(project.root, revision);
  const selected = capture.inspect('beta', 'maintenance');
  assert.equal(selected, capture.inspect('beta', 'maintenance'));
  assert.deepEqual(selected.grants.shell.verification, ['npm test -- beta']);
  assert.ok(Object.isFrozen(selected.grants.shell.commands));
  assert.deepEqual(capture.inspect('alpha', 'testing').grants.shell.commands, []);
  assert.throws(() => capture.inspect('constructor', 'testing'), /Unknown/);
  assert.throws(
    () => architecture.captureAuthority(project.root, changed),
    /Invalid locked contract/,
  );
  assert.throws(() => architecture.captureAuthority(project.root, 'HEAD'), /revision/);
});

test('ARC-18 rejects mixed catalogs and broken references outside the selected activity', (t) => {
  const project = new OwnershipProject(t);
  prepare(project);
  const path = root + 'components/beta.yaml';
  const beta = project.capture.components.beta!;
  project.yaml(path, beta);
  assert.throws(() => architecture.captureAuthority(project.root, commit(project)), /operations/);
  const task = {
    ...mapping,
    role: 'missing',
    profile: 'standard',
    instructions: 'Inspect',
    standards: [],
  };
  project.yaml(path, { ...beta, activities: { maintenance: task } });
  assert.throws(
    () => architecture.captureAuthority(project.root, commit(project)),
    /beta\/maintenance.*missing/,
  );
});

test('ARC-24 validates unused groups and binds Architect scripts before activation', (t) => {
  const project = new OwnershipProject(t);
  const first = architecture.captureAuthority(project.root, prepare(project));
  const { capabilities } = first.project;
  const path = root + 'project.yaml';
  project.yaml(path, {
    ...first.project,
    capabilities: { ...capabilities, groups: { unused: { include: ['missing'] } } },
  });
  assert.throws(() => architecture.captureAuthority(project.root, commit(project)), /missing/);
  const host = { ...capabilities.environments.host, commands: ['node'], scripts: ['compare'] };
  project.yaml(path, {
    ...first.project,
    capabilities: { ...capabilities, environments: { host } },
  });
  assert.throws(
    () => architecture.captureAuthority(project.root, commit(project)),
    /Unprovisioned/,
  );
  project.write(root + 'scripts/compare.ts', 'console.log("approved");');
  assert.throws(
    () => architecture.captureAuthority(project.root, commit(project)),
    /Architect ownership/,
  );
});
