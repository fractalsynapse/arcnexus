import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCapabilities } from '../../src/index.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;
const catalog = {
  environments: {
    development: {
      bash: '5.3.9(1)-release',
      commands: ['git diff', 'npm test', 'rg', 'node'],
      scripts: ['compare'],
    },
  },
  groups: {
    source: { commands: ['git diff', 'rg'] },
    investigate: { include: ['source'], commands: ['node', 'compare'] },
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
    commands: ['git diff', 'rg', 'node', 'npm test'],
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

test('ARC-24 bind context in grant arguments and checks without exposing a host path', () => {
  const check = 'npm test -- {owner} --path {workspace}';
  const resolve = (command: string) =>
    resolveCapabilities(
      {
        ...catalog,
        environments: { development: { ...catalog.environments.development, commands: [command] } },
      },
      { ...activity, shell: { commands: [command] }, verification: [command] },
      'owner',
    );
  const { shell } = resolve(check);
  assert.deepEqual(shell.commands, ['npm test -- owner --path .']);
  assert.deepEqual(shell.verification, shell.commands);
  for (const invalid of [
    '{owner} test',
    'npm test -- prefix{owner}',
    'npm test -- {unknown}',
    '{workspace}',
  ]) {
    assert.throws(() => resolve(invalid), /command|argument/i);
  }
});

test('ARC-25 optional checks remain distinct and bind only provisioned services', () => {
  const development = { ...catalog.environments.development, services: ['tests'] };
  const resolve = (service: string, verification: string[] = []) =>
    resolveCapabilities(
      { ...catalog, environments: { development } },
      {
        ...activity,
        shell: {
          ...activity.shell,
          optionalChecks: [{ command: activity.verification[0], service }],
        },
        verification,
      },
      'example',
    ).shell;
  const shell = resolve('tests');
  assert.deepEqual(shell.verification, []);
  assert.deepEqual(shell.optionalChecks, ['npm test -- example']);
  assert.deepEqual(shell.checkServices, { 'npm test -- example': 'tests' });
  assert.throws(() => resolve('db'), /service/);
  assert.throws(() => resolve('tests', ['npm test -- example']), /Duplicate/);
});

test('ARC-24 script inspection requires a runtime and rejects executable shadowing', () => {
  const inspect = (script: string, commands: string[]) =>
    resolveCapabilities(
      {
        ...catalog,
        environments: {
          development: { ...catalog.environments.development, commands, scripts: [script] },
        },
      },
      { ...activity, shell: { commands: [...commands, script] }, verification: [] },
      'example',
    );
  assert.throws(() => inspect('compare', ['rg']), /node/);
  for (const script of ['bash', 'git', '../compare', 'two words'])
    assert.throws(() => inspect(script, ['git diff', 'node']), /script/);
});

test('ARC-24 restart authority requires the exact provisioned target at capture', () => {
  const commands = ['arc-stack restart'];
  const host = { bash: 'approved', commands, scripts: [], services: ['cache'] };
  const resolve = (restartService?: string, enabled = true) =>
    resolveCapabilities(
      { environments: { host }, groups: {}, resources: [] },
      {
        environment: 'host',
        shell: { commands: enabled ? commands : [], restartService },
        data: { resources: [] },
        verification: [],
      },
      'example',
    );
  assert.throws(() => resolve(), /restart/i);
  assert.throws(() => resolve('db'), /restart/i);
  assert.throws(() => resolve('cache', false), /restart/i);
  assert.equal(resolve('cache').shell.restartService, 'cache');
});

test('ARC-25 scopes exact checks only when the captured owner is an argument', () => {
  const resolve = (command: string) =>
    resolveCapabilities(
      { ...catalog, applicability: { [command]: 'owner-test-suites' } },
      { ...activity, verification: [command] },
      'example',
    ).shell;
  assert.deepEqual(resolve('npm test -- {owner}').checkScopes, {
    'npm test -- example': { owner: 'example', applicability: 'owner-test-suites' },
  });
  assert.throws(() => resolve('npm test -- example'), /owner/);
  assert.throws(() => resolve('npm test'), /owner/);
});

test('ARC-18 basic groups apply once to enabled shells and SQL requires relations', () => {
  const input = {
    ...catalog,
    defaults: ['basic'],
    groups: { ...catalog.groups, basic: { commands: ['rg', 'arc-sql'] } },
    environments: {
      development: {
        ...catalog.environments.development,
        commands: [...catalog.environments.development.commands, 'arc-sql'],
      },
    },
  };
  const resolve = (commands: string[], resources: string[]) =>
    resolveCapabilities(
      input,
      { environment: 'development', shell: { commands }, data: { resources }, verification: [] },
      'example',
    ).shell.commands;
  assert.deepEqual(resolve(['rg'], ['activities']), ['rg', 'arc-sql']);
  assert.deepEqual(resolve(['git diff'], []), ['rg', 'git diff']);
  assert.deepEqual(resolve([], ['activities']), []);
  assert.throws(() => resolve(['arc-sql'], []), /resources/);
});

test('EX-40/42 private verification requires an explicit environment and exact command', () => {
  const check = { command: activity.verification[0], fixture: 'postgresql' };
  const resolve = (entry: object, postgresql = true) =>
    resolveCapabilities(
      {
        ...catalog,
        environments: {
          development: {
            ...catalog.environments.development,
            ...(postgresql && { fixtures: ['postgresql'] }),
          },
        },
      },
      { ...activity, verification: [entry] },
      'example',
    ).shell;
  assert.deepEqual(resolve(check).postgresqlChecks, ['npm test -- example']);
  assert.deepEqual(resolve({ ...check, supervised: true }).supervisedChecks, [
    'npm test -- example',
  ]);
  assert.throws(() => resolve({ ...check, supervised: true, service: 'tests' }));
  assert.throws(() => resolve(check, false), /fixture/);
  assert.throws(() => resolve({ ...check, service: 'tests' }));
  assert.throws(() => resolve({ ...check, path: '/tmp' }));
});

test('EX-40 private fixture checks can also bind a provisioned scoped service', () => {
  const check = { command: activity.verification[0], fixture: 'postgresql', service: 'tests' };
  const resolve = (services: string[]) =>
    resolveCapabilities(
      {
        ...catalog,
        environments: {
          development: {
            ...catalog.environments.development,
            fixtures: ['postgresql'],
            services,
          },
        },
      },
      { ...activity, verification: [check] },
      'example',
    ).shell;
  const shell = resolve(['tests']);
  assert.deepEqual(shell.postgresqlChecks, ['npm test -- example']);
  assert.deepEqual(shell.checkServices, { 'npm test -- example': 'tests' });
  assert.throws(() => resolve(['db']), /service/);
});

test('EX-40 supervised checks can bind a provisioned scoped service', () => {
  const check = {
    command: activity.verification[0],
    supervised: true,
    service: 'tests',
  };
  const shell = resolveCapabilities(
    {
      ...catalog,
      environments: {
        development: { ...catalog.environments.development, services: ['tests'] },
      },
    },
    { ...activity, verification: [check] },
    'example',
  ).shell;
  assert.deepEqual(shell.supervisedChecks, ['npm test -- example']);
  assert.deepEqual(shell.checkServices, { 'npm test -- example': 'tests' });
});

test('ARC-30 binds only adjacent local and provider activity commands', () => {
  const input = {
    ...catalog,
    environments: { development: { ...catalog.environments.development, services: ['tests'] } },
  };
  const local = 'npm test -- {owner}';
  const remote = { command: 'npm test -- managed', service: 'tests', parallelWith: local };
  const bind = (verification: unknown[]) =>
    resolveCapabilities(input, { ...activity, verification }, 'example').shell;
  assert.deepEqual(bind([local, remote]).parallelWith, {
    'npm test -- managed': 'npm test -- example',
  });
  assert.throws(() => bind([remote, local]), /parallelWith/);
  assert.throws(() => bind([{ command: local, service: 'tests' }, remote]), /parallelWith/);
});

test('owner diagnostics follow explicit grants and stay separate from acceptance', () => {
  const command = 'npm run probe';
  const augmented = {
    ...catalog,
    environments: {
      development: {
        ...catalog.environments.development,
        commands: [...catalog.environments.development.commands, command],
      },
    },
    ownerProbes: { [command]: 'npm run probe -- {owner}' },
  };
  const mapping = { ...activity, shell: { commands: ['npm test', command] } };
  const { shell } = resolveCapabilities(augmented, mapping, 'example');
  assert.deepEqual(shell.diagnostics, ['npm run probe -- example']);
  assert.deepEqual(shell.verification, ['npm test -- example']);
  assert.equal(resolveCapabilities(augmented, activity, 'example').shell.diagnostics, undefined);
  assert.throws(() =>
    resolveCapabilities(
      { ...augmented, ownerProbes: { [command]: 'npm test -- foreign' } },
      mapping,
      'example',
    ),
  );
});
