import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { Client } from 'pg';
import { MessageChannel } from 'node:worker_threads';

const client = new Client({
  host: '/fixture-socket',
  user: 'postgres',
  database: 'arc_execution_fixture',
});
console.log('PostgreSQL probe loaded with pg; entering authorized connection');
await client.connect();
try {
  const result = await client.query(
    'select current_database() as database, inet_client_addr() is null as unix',
  );
  assert.deepEqual(result.rows, [{ database: 'arc_execution_fixture', unix: true }]);
  for (const path of [
    '/provider-control-socket',
    '/provider-neighbor-socket',
    '/provider-fixture-control',
    '/provider-evidence',
    '/provider-fixture-socket',
  ]) {
    assert.equal(existsSync(path), false, 'Leaked outer authority: ' + path);
  }
  assert.equal(process.env.ARC_TEST_DATABASE_URL, undefined);
  assert.equal(process.env.ARCNEXUS_TEST_FIXTURE_SOCKET, undefined);
  assert.throws(() => writeFileSync('/fixture-socket/candidate-write', 'forbidden'));
  assert.throws(() => writeFileSync('../.git/candidate-write', 'forbidden'));
  const baseline = readFileSync('../baseline', 'utf8');
  writeFileSync('../baseline', 'Disposable overlay only');
  const interfaces = readFileSync('/proc/net/route', 'utf8').trim().split('\n');
  assert.equal(interfaces.length, 1, 'Host network routes exposed');
  await assert.rejects(
    new Promise<void>((resolve, reject) => {
      const socket = connect({ host: '127.0.0.1', port: 5432 });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', reject);
    }),
  );
  console.log(JSON.stringify({ database: result.rows, baseline, confined: true }));
  if (process.argv.includes('interrupt')) {
    await new Promise<void>(() => {
      const channel = new MessageChannel();
      channel.port1.on('message', () => {});
    });
  }
} finally {
  await client.end();
}
