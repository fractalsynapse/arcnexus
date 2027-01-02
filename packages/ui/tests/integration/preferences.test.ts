import { platformMigrations } from '../../../../apps/db/src/index.js';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import { dataPlugin } from '../../../data/src/index.js';
import {
  databasePlugin,
  isolatedPostgresPlugin,
  isolatedPostgresUrl,
} from '../../../database/src/index.js';
import { uiPreferencesResource } from '../../src/preferences/schema.js';
import { uiPreferencesDataPlugin } from '../../src/preferences/server.js';

export const suite = {
  owner: 'ui',
  level: 'integration',
  tags: ['postgresql'],
} as const;

async function bindPreferences(t: TestContext) {
  const context = new Context();
  await context.use(isolatedPostgresPlugin(t));
  const { database } = context.isolatedPostgres;
  await context.use(databasePlugin(database, platformMigrations));
  await context.database.apply();
  await context.use(dataPlugin(() => true));
  await context.use(uiPreferencesDataPlugin(database));
  return context.data;
}

test(
  'preferences read and update retain exact values per operator',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const data = await bindPreferences(t);

    const operator = { principal: 'operator-a', project: 'preferences-test' };
    const other = { ...operator, principal: 'operator-b' };
    const resource = uiPreferencesResource;
    const dark = { kind: 'site', selected: 'dark' };
    const light = { kind: 'site', selected: 'light' };
    const display = { kind: 'display', workspace: 'plan', panel: 'main', selected: 'summary' };

    assert.deepEqual(await data.invoke(operator, resource, 'read', {}), { entries: [] });
    assert.deepEqual(await data.invoke(operator, resource, 'update', { entries: [dark] }), {
      entries: [dark],
    });
    const otherTheme = { kind: 'site', selected: 'custom' };
    await data.invoke(other, resource, 'update', { entries: [otherTheme] });
    const imported = { entries: [light, display], preserveExisting: true };
    assert.deepEqual(await data.invoke(operator, resource, 'update', imported), {
      entries: [display, dark],
    });
    await data.invoke(operator, resource, 'update', { entries: [light] });
    assert.deepEqual(await data.invoke(operator, resource, 'read', {}), {
      entries: [display, light],
    });
    assert.deepEqual(await data.invoke(other, resource, 'read', {}), {
      entries: [otherTheme],
    });
  },
);
