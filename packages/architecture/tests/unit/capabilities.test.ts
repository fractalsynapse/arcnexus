import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCapabilities } from '../../src/index.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;
const catalog = {
  environments: {
    development: {
      bash: '5.3.9(1)-release',
      commands: ['git diff', 'npm test', 'rg'],
      scripts: ['compare'],
    },
  },
  groups: {
    source: { commands: ['git diff', 'rg'] },
    investigate: { include: ['source'], commands: ['compare'] },
  },
  resources: ['activities'],
};
const activity = {
  environment: 'development',
  shell: { include: ['investigate'], commands: ['npm test'] },
  data: { resources: ['activities'] },
  verification: ['npm test -- {owner}'],
};

test('ARC-13, ARC-24 and ARC-25 resolve transitive grants and bind verification at capture', () => {
  const result = resolveCapabilities(catalog, activity, 'example');
  assert.deepEqual(result.shell, {
    environment: 'development',
    commands: ['git diff', 'rg', 'npm test'],
    scripts: ['compare'],
    verification: ['npm test -- example'],
  });
  assert.deepEqual(result.resources, ['activities']);
  assert.equal(result.bash, '5.3.9(1)-release');
  assert.throws(() => resolveCapabilities(catalog, activity, 'foreign; other'), /owner/);
  assert.throws(
    () => resolveCapabilities(catalog, { ...activity, verification: ['npm testing'] }, 'example'),
    /verification/,
  );
  assert.throws(
    () =>
      resolveCapabilities(catalog, { ...activity, shell: { commands: ['missing'] } }, 'example'),
    /missing/,
  );
  assert.throws(
    () =>
      resolveCapabilities(
        { ...catalog, groups: { investigate: { include: ['investigate'] } } },
        activity,
        'example',
      ),
    /cycle/,
  );
});

test('ARC-18 empty activities inherit no commands or relations from their environment', () => {
  const empty = resolveCapabilities(
    catalog,
    { environment: 'development', shell: {}, data: { resources: [] }, verification: [] },
    'example',
  );
  assert.deepEqual(empty.shell.commands, []);
  assert.deepEqual(empty.shell.scripts, []);
  assert.deepEqual(empty.resources, []);
});
