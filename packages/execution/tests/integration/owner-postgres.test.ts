import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CheckCacheFixture } from '../fixtures/check-cache.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['postgresql', 'native'],
} as const;

const probe = `
const { Client } = require('/usr/local/lib/arcnexus/node_modules/pg');
if (!process.env.ARC_TEST_DATABASE_URL) throw new Error('PostgreSQL fixture was not supplied');
const client = new Client({connectionString: process.env.ARC_TEST_DATABASE_URL});
client.connect().then(async () => {
  try {
    const { rows } = await client.query("select inet_server_addr() as address, version()");
    if (rows[0].address !== null) throw new Error('PostgreSQL must use a Unix socket');
    await client.query("create table owned_fixture (id int)");
    console.log(rows[0].version);
  } finally { await client.end(); }
}).catch(error => { console.error(error); process.exitCode = 1; });
`;

test(
  'the confined owner check receives a fresh Unix-only PostgreSQL fixture',
  {
    skip: process.env.ARC_TEST_PACKAGED_POSTGRES !== '1',
  },
  async (context) => {
    const { task } = new CheckCacheFixture(context);
    Object.assign(task.capture.operations, {
      'owner-tests': {
        id: 'owner-tests',
        category: 'integration-test',
        network: false,
        command: '/usr/bin/node',
        args: ['-e', probe],
        parameters: { 'disposable-postgresql': { type: 'boolean', default: true } },
      },
    });
    const signal = new AbortController().signal;
    for (const activity of ['testing', 'implementation']) {
      const result = await task.check('owner-tests', signal, { owner: 'owner', activity });
      const log = readFileSync(result.log, 'utf8');
      assert.equal(result.status, 0, log);
      assert.match(log, /PostgreSQL 18\./);
    }
  },
);
