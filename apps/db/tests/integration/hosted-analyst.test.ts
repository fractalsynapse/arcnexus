import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, cleanup, type Fixture } from '../fixtures/hosted-analyst.js';
import test from 'node:test';
import { Context } from 'cordis';
import * as app from '../../src/index.js';
import { isolatedPostgresUrl } from '../../../../packages/database/src/index.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;
const pg = { skip: !isolatedPostgresUrl };

async function bind({ host, owner, selection }: Fixture, override: Partial<Fixture['owner']> = {}) {
  const context = new Context();
  await context.use(app.hostedAnalystPlugin(host, { ...owner, ...override }));
  return context.hostedAnalyst.bind(selection);
}

test(
  'DB-1 Host analytics require the bound receipt, worker, revision and exact activity',
  pg,
  async (t) => {
    const f = await setup(t);
    try {
      const { owner, requests, host } = f;
      await assert.rejects(bind(f), /claim/);
      await requests.claim(owner);
      await assert.rejects(bind(f), /claim/);
      await requests.bind(owner, owner.request, 'assigned');
      for (const field of ['remote', 'worker', 'request', 'revision'])
        await assert.rejects(bind(f, { [field]: randomUUID() }), /claim|authority/);
      const { scope, openAnalyst } = await bind(f);
      assert.deepEqual(scope, {
        project: owner.remote,
        principal: 'operator',
        execution: 'assigned',
      });
      await assert.rejects(openAnalyst(owner.remote, ['activities']), /authority/);
      await assert.rejects(openAnalyst(owner.remote, ['execution_history'], 'other'), /authority/);
      for (const query of [
        'SELECT * FROM arcnexus_analytics.principals',
        "SELECT * FROM arcnexus_analytics.allocate_reader('foreign',NULL,'{}',NULL)",
        'CREATE ROLE unexpected_authority',
      ])
        await assert.rejects(host.query(query), /permission denied/);
      await verifyReader(openAnalyst, owner.remote);
    } finally {
      await cleanup(f);
    }
  },
);

test(
  'DATA-2 departed worker recovery and cancellation revoke readers without Host cleanup',
  pg,
  async (t) => {
    const f = await setup(t);
    try {
      const { requests, owner, caller } = f;
      await requests.claim(owner);
      await requests.bind(owner, owner.request, 'assigned');
      await loseReader(f, async () => {
        assert.equal(await requests.recover(owner, () => true), true);
      });
      owner.worker = randomUUID();
      assert.ok(await requests.claim(owner));
      await loseReader(f, async () => {
        await requests.cancel(caller, owner.request);
      });
    } finally {
      await cleanup(f);
    }
  },
);

async function loseReader(f: Fixture, stop: () => Promise<void>) {
  const { openAnalyst } = await bind(f);
  const open = () => openAnalyst(f.owner.remote, ['execution_history'], 'assigned');
  const lease = await open();
  try {
    const { rows } = await lease.client.query('SELECT session_user AS role');
    const ended = new Promise<void>((resolve) => lease.client.once('end', resolve));
    await stop();
    const after = await f.database.query('SELECT to_regrole($1) AS role', [rows[0].role]);
    assert.equal(after.rows[0].role, null);
    await ended;
    await assert.rejects(open(), /claim/);
  } finally {
    await lease.close();
  }
}

test(
  'EX-16 the same worker reclaiming a receipt cannot revive old reader authority',
  pg,
  async (t) => {
    const f = await setup(t);
    try {
      const { requests, owner } = f;
      await requests.claim(owner);
      await requests.bind(owner, owner.request, 'assigned');
      const stale = await bind(f);
      assert.ok(await requests.recover(owner, () => true));
      assert.ok(await requests.claim(owner));
      const open = async () => {
        const lease = await stale.openAnalyst(owner.remote, ['execution_history'], 'assigned');
        await lease.close();
      };
      await assert.rejects(open(), /claim/);
    } finally {
      await cleanup(f);
    }
  },
);

async function verifyReader(
  openAnalyst: Awaited<ReturnType<typeof bind>>['openAnalyst'],
  remote: string,
) {
  const lease = await openAnalyst(remote, ['execution_history'], 'assigned');
  try {
    await assert.rejects(
      lease.client.query('SELECT * FROM arcnexus_analytics.reader_claim(NULL,NULL,NULL,NULL)'),
      /permission denied/,
    );
    const result = await lease.client.query('SELECT * FROM arcnexus_analytics.identity');
    assert.deepEqual(result.rows, [{ project: remote, execution: 'assigned' }]);
    await assert.rejects(
      lease.client.query('SELECT * FROM arcnexus_analytics.activities'),
      /permission denied/,
    );
  } finally {
    await lease.close();
  }
}
