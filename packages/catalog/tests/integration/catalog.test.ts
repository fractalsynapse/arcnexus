import { platformMigrations } from '../../../../apps/db/src/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import { dataPlugin } from '../../../data/src/index.js';
import {
  databasePlugin,
  isolatedPostgresPlugin,
  isolatedPostgresUrl,
} from '../../../database/src/index.js';
import { catalogDataPlugin, catalogPlugin, importSchema, projectSchema } from '../../src/index.js';

export const suite = {
  owner: 'catalog',
  level: 'integration',
  tags: ['postgresql'],
} as const;

const original = 'a'.repeat(40);
const newer = 'b'.repeat(40);
const remote = 'https://github.com/example/project.git';

test('Catalog public schemas preserve project identity and keep bindings out of projections', () => {
  const id = 'ed886146-37bc-45d9-865d-6e88d6d78897';
  const entry = { id, remote, revision: original };
  assert.deepEqual(projectSchema.parse(entry), entry);
  assert.equal(projectSchema.safeParse({ ...entry, revision: 'unverified' }).success, false);
  assert.equal(projectSchema.safeParse({ ...entry, credential: 'private-binding' }).success, false);
  assert.deepEqual(importSchema.parse({ remote, credential: ' private-binding ' }), {
    remote,
    credential: 'private-binding',
  });
});

test(
  'Database setup supports persisted Catalog selections and public projections',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const context = new Context();
    await context.use(isolatedPostgresPlugin(t));
    const { database } = context.isolatedPostgres;
    let revision = original;
    await context.use(databasePlugin(database, platformMigrations));
    await context.database.apply();
    await context.use(
      catalogPlugin(database, async ({ remote }) => {
        if (remote.endsWith('/unavailable.git')) throw new Error('Repository unavailable');
        return { revision, credential: 'private-binding' };
      }),
    );
    await context.use(dataPlugin(() => true));
    await context.use(catalogDataPlugin);

    const principal = 'operator-a';
    const invoke = (operation: string, input: unknown) =>
      context.data.invoke({ principal, project: '' }, 'projects', operation, input);
    const entry = projectSchema.parse(await invoke('create', { remote }));
    await assertPersistedSettings(context.catalog, principal, entry.id);

    revision = newer;
    await assertSelection(invoke, entry);
  },
);

async function assertPersistedSettings(catalog: Context['catalog'], principal: string, id: string) {
  await catalog.saveDocumentationDirectories(principal, id, original, ['docs', 'guides']);
  assert.deepEqual(await catalog.documentationDirectories(principal, id), ['docs', 'guides']);
  assert.equal(await catalog.resolve('operator-b', id), undefined);
}

async function assertSelection(
  invoke: (operation: string, input: unknown) => Promise<unknown>,
  entry: { id: string; remote: string; revision: string },
) {
  const { id } = entry;
  const expected = { id, remote, revision: original };
  assert.deepEqual(entry, expected);
  await assert.rejects(invoke('create', { remote: 'https://github.com/example/unavailable' }), {
    message: 'Repository unavailable',
  });
  assert.deepEqual(await invoke('list', {}), { entries: [expected] });
  assert.deepEqual(await invoke('probe', { id }), { reachable: true, revision: newer });
  assert.deepEqual(await invoke('read', { id }), expected);
  await assert.rejects(invoke('update', { id, expectedRevision: newer }), {
    message: 'Project revision changed',
  });
  assert.deepEqual(await invoke('read', { id }), expected);
  assert.deepEqual(await invoke('delete', { id }), expected);
  assert.deepEqual(await invoke('list', {}), { entries: [] });
  assert.deepEqual(await invoke('create', { remote }), { id, remote, revision: newer });
}
