import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

/** Consume outer-only test infrastructure without turning its inputs into candidate grants. */
export class PostgresqlProvider {
  readonly socket = required('ARCNEXUS_TEST_FIXTURE_SOCKET');
  readonly storage = required('ARCNEXUS_TEST_RETAINED_STORAGE');
  readonly control = required('ARCNEXUS_TEST_FIXTURE_CONTROL');
  readonly url = required('ARC_TEST_DATABASE_URL');
  readonly neighbor = required('ARCNEXUS_TEST_NEIGHBOR_DATABASE_URL');
  readonly runtime = {
    image: required('ARCNEXUS_TEST_RUNTIME_IMAGE'),
    base: required('ARCNEXUS_TEST_RUNTIME_BASE'),
  };
  readonly ready: { fixture: string; neighbor: string; state: string };

  /** Read readiness published after all independent SQL controls pass. */
  constructor() {
    this.ready = JSON.parse(readFileSync(join(this.control, 'ready.json'), 'utf8'));
    assert.equal(this.ready.state, 'ready');
    assert.notEqual(this.ready.fixture, this.ready.neighbor);
  }

  /** Establish three distinct live databases over real Unix sockets. */
  async controls() {
    await sql(this.url, 'arc_execution_control');
    await sql(this.neighbor, 'arc_execution_neighbor');
    await sql(
      { host: this.socket, user: 'postgres', database: 'arc_execution_fixture' },
      'arc_execution_fixture',
    );
  }

  /** Request exact-owner disposal using the external controller, never Docker in a check. */
  async dispose(fixture: string) {
    const requestId = randomUUID();
    const response = join(this.control, 'response-' + requestId + '.json');
    const pending = join(this.control, requestId + '.pending');
    await new Promise<void>((resolve, reject) => {
      const watcher = watch(this.control, () => {
        if (!existsSync(response)) return;
        watcher.close();
        resolve();
      });
      watcher.on('error', reject);
      writeFileSync(pending, JSON.stringify({ requestId, fixture, action: 'dispose' }));
      renameSync(pending, join(this.control, 'request-' + requestId + '.json'));
      if (existsSync(response)) {
        watcher.close();
        resolve();
      }
    });
    const result = JSON.parse(readFileSync(response, 'utf8'));
    assert.equal(result.requestId, requestId);
    assert.equal(result.fixture, fixture);
    return result;
  }

  /** Verify socket removal and both independent surviving positive controls. */
  async stopped() {
    assert.equal(existsSync(join(this.socket, '.s.PGSQL.5432')), false);
    await assert.rejects(
      sql(
        { host: this.socket, user: 'postgres', database: 'arc_execution_fixture' },
        'arc_execution_fixture',
      ),
    );
    await sql(this.url, 'arc_execution_control');
    await sql(this.neighbor, 'arc_execution_neighbor');
  }
}

/** Missing infrastructure is setup failure, never intended behavioral red. */
function required(name: string) {
  const value = process.env[name];
  assert(value, 'Native PostgreSQL setup missing ' + name);
  return value;
}

/** Assert database identity and Unix transport with a real client. */
async function sql(
  connection: string | { host: string; user: string; database: string },
  name: string,
) {
  const client = new Client(
    typeof connection === 'string' ? { connectionString: connection } : connection,
  );
  await client.connect();
  try {
    const result = await client.query(
      'select current_database() as database, inet_client_addr() is null as unix',
    );
    assert.deepEqual(result.rows, [{ database: name, unix: true }]);
  } finally {
    await client.end();
  }
}
