import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { Client } from 'pg';

async function probe() {
  assert.deepEqual(readdirSync('/run/arc'), ['.s.PGSQL.5432']);
  for (const path of [
    '/var/run/docker.sock',
    '/run/secrets',
    '.git',
    '/run/arc/.s.PGSQL.5432.lock',
  ])
    assert(!existsSync(path));
  assert.throws(() => writeFileSync('/run/arc/write', 'denied'));
  assert.equal(process.env.PGPASSWORD, undefined);
  assert.equal(readFileSync('/proc/net/route', 'utf8').trim().split('\n').length, 1);
  const db = new Client({ connectionString: process.env.ARC_TEST_DATABASE_URL });
  await db.connect();
  try {
    const { rows } = await db.query(
      'SELECT current_database() AS name, inet_client_addr() IS NULL AS local',
    );
    assert.deepEqual(rows, [{ name: 'postgres', local: true }]);
    await db.query('CREATE TABLE private_marker(id int)');
    await verifyMarker(db);
    writeFileSync('baseline', 'temporary only');
    console.log('private SQL confirmed');
    if (process.argv[2] === 'failure') await new Promise(() => db.on('notification', () => {}));
  } finally {
    await db.end();
  }
}
if (process.argv[2]) void probe();
else test('receipt survives the check', probe);

async function verifyMarker(db: Client) {
  if (!process.argv[2]) {
    const marker = readFileSync('baseline', 'utf8');
    const result = await db.query('SELECT $1::text AS marker', [marker]);
    assert.equal(result.rows[0].marker, 'corrected', 'missing receipt');
  }
}
