import { hostedProjectCoordination, Journal } from '../../../../packages/coordination/src/index.js';
import { analyticalDatabase } from '../fixtures/analyst.js';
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

async function bind(
  { host, owner, selection }: Fixture,
  override: Partial<Fixture['owner']> = {},
  review?: string,
) {
  const context = new Context();
  await context.use(app.hostedAnalystPlugin(host, { ...owner, ...override }));
  return context.hostedAnalyst.bind(selection, review);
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

test(
  'DB-1 granting Host access serializes with lease grants until transaction end',
  pg,
  async (t) => {
    const f = await setup(t);
    const context = new Context();
    await context.use(app.databaseSetupPlugin(f.database));
    const available = async () => {
      const result = await f.host.query(
        "SELECT pg_try_advisory_xact_lock(hashtext('arcnexus/roles')::bigint) AS free",
      );
      return result.rows[0].free;
    };
    try {
      assert.equal(await available(), true);
      await f.database.query('BEGIN');
      try {
        await context.databaseSetup.grantAnalystHost(f.role);
        assert.equal(await available(), false);
      } finally {
        await f.database.query('ROLLBACK');
      }
      assert.equal(await available(), true);
    } finally {
      await cleanup(f);
    }
  },
);

test('DB-1 concurrent Host workers grant and retire independent roles', pg, async (t) => {
  const shared = await analyticalDatabase(t);
  const workers = await Promise.allSettled(
    ['one', 'two', 'three'].map(async () => {
      const f = await setup(t, undefined, shared);
      try {
        await f.requests.claim(f.owner);
        await f.requests.bind(f.owner, f.owner.request, 'assigned');
        const { openAnalyst } = await bind(f);
        await verifyReader(openAnalyst, f.owner.remote);
      } finally {
        await cleanup(f);
      }
    }),
  );
  for (const result of workers) if (result.status === 'rejected') throw result.reason;
  const remaining = await shared.isolatedPostgres.database.query(
    'SELECT FROM arcnexus_analytics.principals',
  );
  assert.equal(remaining.rowCount, 0);
});

test('DB-1 an evidence-only reader derives execution from the live claim', pg, async (t) => {
  const resources = ['execution_evidence'];
  const f = await setup(t, { commands: [], resources });
  try {
    const { requests, owner } = f;
    await requests.claim(owner);
    await requests.bind(owner, owner.request, 'assigned');
    const { scope, openAnalyst } = await bind(f);
    assert.equal(scope.execution, 'assigned');
    await assert.rejects(openAnalyst(owner.remote, resources, 'other'), /authority/);
    const lease = await openAnalyst(owner.remote, resources, 'assigned');
    try {
      const { rows } = await lease.client.query(
        'SELECT execution FROM arcnexus_analytics.identity',
      );
      assert.deepEqual(rows, [{ execution: 'assigned' }]);
      await assert.rejects(
        lease.client.query('SELECT * FROM arcnexus_analytics.execution_history'),
        /permission denied/,
      );
    } finally {
      await lease.close();
    }
  } finally {
    await cleanup(f);
  }
});

async function delivery(f: Fixture, connectionString: string) {
  const { owner, database, requests } = f;
  await requests.claim(owner);
  const root = hostedProjectCoordination({
    project: owner.remote,
    worker: owner.worker,
    request: owner.request,
    connectionString,
    exclusivePublication: true,
  }).admit(owner.remote, 'Architect');
  assert(root instanceof Journal);
  await requests.bind(owner, owner.request, root.taskID);
  const child = root.child('Delivery', 'architecture:delivery');
  assert(child instanceof Journal);
  await database.query(
    `INSERT INTO arcnexus_coordination.artifacts(project,reference,execution,digest,contents,text_content)
 SELECT $1,id,id,'digest','contents',true FROM unnest($2::text[]) id`,
    [owner.remote, [root.taskID, child.taskID, 'sibling']],
  );
  return { root, child };
}
test(
  'a delivery reviewer reads the claimed approval and its own active evidence only',
  pg,
  async (t) => {
    const resources = ['execution_evidence'];
    const shared = await analyticalDatabase(t);
    const f = await setup(t, { commands: [], resources }, shared, true);
    const { root, child } = await delivery(f, shared.isolatedPostgres.url);
    try {
      await verifyDelivery(f, root, child);
    } finally {
      root.close();
      await cleanup(f);
      await f.database.end();
    }
  },
);
async function verifyDelivery(f: Fixture, root: Journal, child: Journal) {
  const { owner } = f;
  const resources = ['execution_evidence'];
  const unrelated = await bind(f, {}, 'sibling');
  await assert.rejects(
    unrelated.openAnalyst(owner.remote, resources, unrelated.scope.execution),
    /claim/,
  );
  const review = await bind(f, {}, child.taskID);
  const open = () => review.openAnalyst(owner.remote, resources, review.scope.execution);
  const lease = await open();
  try {
    const { rows } = await lease.client.query(
      'SELECT execution FROM arcnexus_analytics.execution_evidence ORDER BY execution',
    );
    assert.deepEqual(
      rows,
      [root.taskID, child.taskID].sort().map((execution) => ({ execution })),
    );
    child.finish({ kind: 'satisfied' });
    assert.equal(
      (await lease.client.query('SELECT * FROM arcnexus_analytics.execution_evidence')).rowCount,
      1,
    );
  } finally {
    await lease.close();
  }
  await assert.rejects(open(), /claim/);
}
