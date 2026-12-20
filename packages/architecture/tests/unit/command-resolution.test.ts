import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCapabilities } from '../../src/index.js';
import { mapping } from '../fixtures/activity.js';
export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;
const template = 'npm test -- {owner}';
const catalog = {
  environments: { host: { bash: '5.2.15(1)-release', commands: ['npm test'], scripts: [] } },
  resources: [],
  groups: { tests: { commands: ['npm test'] } },
};
const activity = { ...mapping, shell: { include: ['tests'] }, verification: [template] };

test('ARC-24 resolve a group and trusted owner without changing the authored command', () => {
  assert.deepEqual(resolveCapabilities(catalog, activity, 'work').shell.verification, [
    'npm test -- work',
  ]);
  assert.deepEqual(activity.verification, [template]);
});
test('ARC-24 empty grants inherit no executable authority', () => {
  assert.deepEqual(resolveCapabilities(catalog, mapping, 'work').shell.commands, []);
  assert.throws(
    () => resolveCapabilities(catalog, { ...activity, shell: {} }, 'work'),
    /Unavailable/,
  );
});
test('ARC-24 typed overrides and unknown fields are refused at admission', () => {
  for (const shell of [
    { commands: [{ operation: 'tests' }] },
    { parameters: { owner: 'foreign' } },
  ])
    assert.throws(
      () => resolveCapabilities(catalog, { ...activity, shell }, 'work'),
      /commands|parameters/,
    );
});
test('ARC-24 substitutions and separators cannot expand a verification command', () => {
  for (const extra of ['; echo unexpected', '$(not-a-command)', '{unknown}'])
    assert.throws(
      () =>
        resolveCapabilities(
          catalog,
          { ...activity, verification: [template + ' ' + extra] },
          'work',
        ),
      /Unavailable|Invalid/,
    );
  assert.throws(() => resolveCapabilities(catalog, activity, 'work;echo'), /owner/);
});
test('ARC-24 applicability binds each policy to the exact resolved command and owner', () => {
  const resolve = (rule: string) =>
    resolveCapabilities({ ...catalog, applicability: { [template]: rule } }, activity, 'work');
  for (const applicability of ['owner-test-suites', 'owner-format-files', 'owner-lint-files'])
    assert.deepEqual(resolve(applicability).shell.checkScopes?.['npm test -- work'], {
      owner: 'work',
      applicability,
    });
  assert.throws(() => resolve('invented-policy'), /applicability/);
});
