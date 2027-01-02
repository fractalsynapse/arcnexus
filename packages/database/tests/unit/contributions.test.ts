import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import * as setup from '../../../../apps/db/src/index.js';
import {
  databasePlugin,
  migrationFingerprints,
  type MigrationContribution,
} from '../../src/index.js';
import { textDigest } from '../../../foundation/src/index.js';

export const suite = { owner: 'database', level: 'unit', tags: [] } as const;

function domain(owner: string, ...requires: string[]): MigrationContribution {
  return { owner, entries: [{ id: owner + '/create', sql: 'SELECT 1', requires }] };
}

async function assemble(...domains: MigrationContribution[]) {
  const context = new Context();
  await context.use(databasePlugin(new Client(), [...setup.platformMigrations, ...domains]));
  return context.database.migrations;
}

test('the DB app composes complete domain contributions in deployed order before new dependencies', async () => {
  const reports = domain('reports', 'zebra/create');
  const inventory = domain('inventory', 'ui/preferences');
  const zebra = domain('zebra');
  const series = await assemble(reports, zebra, inventory);
  assert.deepEqual(series, await assemble(inventory, reports, zebra));
  assert.deepEqual(
    series.slice(0, migrationFingerprints.length).map(({ id, sql }) => ({
      id,
      bytes: Buffer.byteLength(sql),
      digest: textDigest(sql),
    })),
    migrationFingerprints,
  );
  assert.deepEqual(
    series
      .map((m) => m.id)
      .filter((id) =>
        [reports, inventory, zebra].some(({ entries }) => entries.some((entry) => entry.id === id)),
      ),
    ['inventory/create', 'zebra/create', 'reports/create'],
  );
  assert(Object.isFrozen(series) && series.every(Object.isFrozen));
});

test('a registration error refuses setup before connecting', async () => {
  const item = domain('items');
  await assert.rejects(assemble(item, item), /Duplicate/);
  await assert.rejects(
    assemble({ ...item, entries: [...item.entries, ...item.entries] }),
    /Duplicate/,
  );
  await assert.rejects(assemble(domain('items', 'other/create')), /Unknown/);
  await assert.rejects(
    assemble(domain('items', 'other/create'), domain('other', 'items/create')),
    /Cyclic/,
  );
  await assert.rejects(assemble({ ...item, owner: 'other' }), /owner/);
  await assert.rejects(
    assemble({ ...item, entries: [{ id: 'items/spoof', sql: 'SELECT 1' }] }),
    /prerequisites/,
  );
});

test('omitting or editing a historic domain contribution refuses registration', () => {
  const [first, ...rest] = setup.platformMigrations;
  assert(first);
  assert.throws(() => databasePlugin(new Client(), rest), /historical/);
  const entries = first.entries.map((entry) => ({ ...entry, sql: entry.sql + ' ' }));
  assert.throws(() => databasePlugin(new Client(), [{ ...first, entries }, ...rest]), /historical/);
});
