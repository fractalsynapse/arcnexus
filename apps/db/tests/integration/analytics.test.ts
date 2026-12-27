import { seedProject } from '../fixtures/hosted-analyst.js';
import { randomUUID } from 'node:crypto';
import { WorkflowRequests } from '../../../../packages/coordination/src/index.js';
import assert from 'node:assert/strict';
import { dataPlugin } from '../../../../packages/data/src/index.js';
import test from 'node:test';
import { reader } from '../fixtures/analyst.js';
import { isolatedPostgresUrl } from '../../../../packages/database/src/index.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

test(
  'DB-1 analytical identity cannot read another project or write through its view',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { database, client } = await reader(t);
    await database.query(`INSERT INTO arcnexus_coordination.runs (project,id,goal_id,goal,active)
 VALUES ('a',1,'fixture','one',0),('b',1,'fixture','two',0)`);
    await database.query(`INSERT INTO arcnexus_coordination.events(project,id,run,content)
 SELECT project,1,1,json_build_object('nativeStarted',json_build_object('component',goal,'activity','testing'))::text
 FROM arcnexus_coordination.runs`);
    const result = await client.query(
      'SELECT component,activity FROM arcnexus_analytics.activities',
    );
    assert.deepEqual(result.rows, [{ component: 'one', activity: 'testing' }]);
    await assert.rejects(client.query("UPDATE arcnexus_analytics.principals SET project='b'"), {
      code: '25006',
    });
    await client.query('SET default_transaction_read_only=off');
    for (const query of [
      'SELECT * FROM arcnexus_coordination.events',
      'SELECT * FROM arcnexus_analytics.observations',
      'DELETE FROM arcnexus_analytics.activities',
      "UPDATE arcnexus_analytics.principals SET project='b'",
    ])
      await assert.rejects(client.query(query), /permission denied|cannot delete/i);
  },
);

test(
  'DATA-1 restricted PostgreSQL discovery and aggregates use the authenticated project',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { context, client, database } = await reader(t);
    await context.use(dataPlugin(() => true));
    const scope = { project: 'a', principal: 'reviewer' };
    await assert.rejects(
      context.data.postgres({ ...scope, project: 'foreign' }, client),
      /project/,
    );
    await assert.rejects(context.data.postgres(scope, database), /project/);
    const query = await context.data.postgres(scope, client);
    const index = (await query({ action: 'index' })) as { relations: { name: string }[] };
    assert.deepEqual(
      index.relations.map((r) => r.name),
      ['activities'],
    );
    const result = await query({
      action: 'sql',
      exec: 'SELECT count(*) AS attempts FROM activities',
    });
    assert.deepEqual(result, [{ attempts: '0' }]);
    await assert.rejects(
      query({ action: 'sql', exec: 'SELECT * FROM observations' }),
      /unavailable/,
    );
  },
);

test(
  'DB-1 retirement removes only the scoped analytical login',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { context, database, client } = await reader(t);
    const setup = context.databaseSetup;
    const { user } = await setup.analyst('a', ['executions']);
    await setup.retireAnalyst(user);
    await setup.retireAnalyst(user);
    assert.deepEqual((await database.query('SELECT to_regrole($1) AS role', [user])).rows, [
      { role: null },
    ]);
    await assert.rejects(setup.retireAnalyst('postgres'), /Invalid analyst/);
    await client.query('SELECT * FROM arcnexus_analytics.activities');
  },
);

test(
  'DATA-1 join usage to conversations and trace workflow events without leaking foreign rows',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { context, client, database } = await reader(t, [
      'conversations',
      'turn_usage',
      'handoffs',
    ]);
    await context.use(dataPlugin(() => true));
    const query = await context.data.postgres({ project: 'a', principal: 'reviewer' }, client);
    await database.query(`INSERT INTO arcnexus_coordination.runs(project,id,goal_id,goal,active) VALUES ('a',1,'fixture','first',0),('b',1,'fixture','foreign',0);
 INSERT INTO arcnexus_coordination.events(project,id,run,content)
 SELECT project,n,1,payload FROM arcnexus_coordination.runs CROSS JOIN (VALUES
 (1,'{"nativeStarted":{"activation":"act","profile":"sol","conversation":"engineering"}}'),
 (2,'{"nativeEvent":{"activation":"act","event":{"type":"turn.completed","usage":{"input_tokens":50,"cached_input_tokens":20}}}}'),
 (3,'{"projectRequest":{"kind":"supplier","owner":"database"}}')) AS e(n,payload)`);
    const sql = (exec: string) => query({ action: 'sql', exec });
    assert.deepEqual(
      await sql(
        'SELECT c.profile, u.uncached_input_tokens, u.output_tokens FROM turn_usage u JOIN conversations c ON u.run=c.run AND u.activation=c.activation',
      ),
      [{ profile: 'sol', uncached_input_tokens: '30', output_tokens: null }],
    );
    assert.deepEqual(await sql('SELECT sequence,kind FROM handoffs'), [
      { sequence: '3', kind: 'supplier' },
    ]);
    await assert.rejects(sql('SELECT * FROM observations'), /unavailable/);
  },
);

test(
  'DATA-1 execution history follows the same task through resume and excludes sibling tasks',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const relations = ['execution_history'];
    const { database, context, client } = await reader(t, relations, 'current');
    await database.query(`INSERT INTO arcnexus_coordination.runs(project,id,task_id,goal_id,goal,active)
 VALUES ('a',1,'current','g','start',0),('a',2,'current','g','resume',0),('a',3,'other','g','sibling',0),('b',1,'current','g','foreign',0);
 INSERT INTO arcnexus_coordination.events(project,id,run,content)
 SELECT project,id,id,json_build_object('stage',goal)::text FROM arcnexus_coordination.runs`);
    await context.use(dataPlugin(() => true));
    const scope = { project: 'a', principal: 'reflection' };
    await assert.rejects(context.data.postgres(scope, client), /authority/);
    await assert.rejects(
      context.data.postgres({ ...scope, execution: 'other' }, client),
      /authority/,
    );
    const admitted = { ...scope, execution: 'current' };
    const query = await context.data.postgres(admitted, client, relations);
    const result = await query({
      action: 'sql',
      exec: 'SELECT event FROM execution_history ORDER BY sequence',
    });
    assert.deepEqual(result, [{ event: { stage: 'start' } }, { event: { stage: 'resume' } }]);
    await assert.rejects(
      client.query('SELECT * FROM arcnexus_analytics.observations'),
      /permission denied/,
    );
    const setup = context.databaseSetup;
    await assert.rejects(setup.analyst('a', relations), /execution/i);
    await assert.rejects(setup.analyst('a', ['observations'], 'current'), /execution/i);
  },
);

test(
  'DATA-2 a login broader than the authorized activity cannot be bound',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { client, context } = await reader(t, ['activities', 'observations']);
    await context.use(dataPlugin(({ resource }) => resource === 'activities'));
    await assert.rejects(
      context.data.postgres({ principal: 'reviewer', project: 'a' }, client, [
        'activities',
        'observations',
      ]),
      /authority/,
    );
  },
);

test(
  'DB-1 loss of an idle reader connection retires its database login',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { database, context } = await reader(t);
    const lease = await context.databaseSetup.openAnalyst('a', ['activities']);
    const { client } = lease;
    try {
      const [{ pid, role }] = (
        await client.query('SELECT pg_backend_pid() AS pid,session_user AS role')
      ).rows;
      const ended = new Promise<void>((resolve) => client.once('end', resolve));
      await database.query('SELECT pg_terminate_backend($1)', [pid]);
      await ended;
      await lease.close();
      assert.deepEqual((await database.query('SELECT to_regrole($1) AS role', [role])).rows, [
        { role: null },
      ]);
    } finally {
      await lease.close();
    }
  },
);

test(
  'DATA-2 concurrent SQL calls on one reader isolate failure and rollback',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { context, client } = await reader(t);
    await context.use(dataPlugin(() => true));
    const endpoint = await context.data.postgres({ project: 'a', principal: 'worker' }, client);
    const sql = (exec: string) => endpoint({ action: 'sql', exec });
    const valid = 'SELECT count(*) AS total FROM activities';
    const [invalid, concurrent] = await Promise.allSettled([
      sql('SELECT missing_column FROM activities'),
      sql(valid),
    ]);
    assert.equal(invalid.status, 'rejected');
    assert.match(String(invalid.reason), /missing_column/);
    assert.deepEqual(concurrent, { status: 'fulfilled', value: [{ total: '0' }] });
    assert.deepEqual(await sql(valid), concurrent.value);
  },
);

test(
  'DATA-2 execution evidence preserves exact artifacts without access to siblings',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const resources = ['execution_evidence', 'execution_history'];
    const { database, context, client } = await reader(t, resources, 'assigned');
    await database.query(`INSERT INTO arcnexus_coordination.artifacts
    (project,reference,execution,digest,contents,text_content) VALUES
    ('a','original','assigned','one',convert_to('café','UTF8'),true),
    ('a','binary','assigned','two',decode('00ff','hex'),false),
    ('a','sibling','another','three','hidden',true),
    ('b','original','assigned','four','foreign',true)`);
    await context.use(dataPlugin(() => true));
    const scope = { principal: 'reviewer', project: 'a', execution: 'assigned' };
    const endpoint = await context.data.postgres(scope, client, resources);
    const exec =
      'SELECT reference,digest,encoding,content FROM execution_evidence ORDER BY reference';
    assert.deepEqual(await endpoint({ action: 'sql', exec }), [
      { reference: 'binary', digest: 'two', encoding: 'base64', content: 'AP8=' },
      { reference: 'original', digest: 'one', encoding: 'utf8', content: 'café' },
    ]);
    await assert.rejects(
      client.query('SELECT * FROM arcnexus_analytics.evidence'),
      /permission denied/,
    );
    await assert.rejects(context.databaseSetup.analyst('a', ['execution_evidence']), /execution/i);
    await assert.rejects(
      context.databaseSetup.analyst('a', [...resources, 'evidence'], 'assigned'),
      /execution/i,
    );
  },
);

test(
  'DATA-1 verification exposes full commands and current inputs alongside historical evidence',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { context, client, database } = await reader(t, ['verification']);
    await context.use(dataPlugin(() => true));
    const query = await context.data.postgres({ project: 'a', principal: 'reviewer' }, client);
    await database.query(`INSERT INTO arcnexus_coordination.runs(project,id,goal_id,goal,active)
 VALUES ('a',1,'fixture','first',0),('b',1,'fixture','foreign',0);
 INSERT INTO arcnexus_coordination.events(project,id,run,content)
 SELECT project,n,1,payload FROM arcnexus_coordination.runs CROSS JOIN (VALUES
 (1,'{"check":{"command":"npm","id":"owner-tests"},"checkInput":"historical"}'),
 (2,'{"check":{"command":"npm","id":"npm test","inputs":{"runtime":"captured"}},"reusedFrom":"first.log"}'),
 (3,'{"check":{"command":"node"}}')) AS e(n,payload)`);
    assert.deepEqual(
      await query({
        action: 'sql',
        exec: 'SELECT command, inputs, reused FROM verification ORDER BY sequence',
      }),
      [
        { command: 'npm', inputs: 'historical', reused: false },
        { command: 'npm test', inputs: { runtime: 'captured' }, reused: true },
        { command: 'node', inputs: null, reused: false },
      ],
    );
  },
);

test(
  'DATA-1 repeated aggregate labels preserve every projection and explicit alias',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { context, client } = await reader(t);
    await context.use(dataPlugin(() => true));
    const query = await context.data.postgres({ project: 'a', principal: 'reviewer' }, client);
    const result = await query({
      action: 'sql',
      exec: 'SELECT min(7),max(9),min(11),max(13),null AS min_2,min(15)',
    });
    assert.deepEqual(result, [{ min: 7, max: 9, min_3: 11, max_2: 13, min_2: null, min_4: 15 }]);
    assert.match(JSON.stringify(await query({ action: 'index' })), /duplicate/i);
  },
);

test(
  'DATA-2 scoped outcome scalars preserve sequence and original events',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { context, client, database } = await reader(t, ['observations', 'executions']);
    await context.use(dataPlugin(() => true));
    await database.query(`INSERT INTO arcnexus_coordination.runs(project,id,goal_id,goal,active) VALUES ('a',1,'fixture','one',0),('b',1,'fixture','foreign',0);
 INSERT INTO arcnexus_coordination.events(project,id,run,content)
 SELECT project,1,1,json_build_object('outcome',json_build_object('kind','cancelled','reason',goal))::text FROM arcnexus_coordination.runs;
 INSERT INTO arcnexus_coordination.events(project,id,run,content) VALUES ('a',2,1,'{}')`);
    const query = await context.data.postgres({ project: 'a', principal: 'reviewer' }, client);
    assert.deepEqual(
      await query({
        action: 'sql',
        exec: 'SELECT sequence,outcome_kind,outcome_reason,event FROM observations ORDER BY sequence',
      }),
      [
        {
          sequence: '1',
          outcome_kind: 'cancelled',
          outcome_reason: 'one',
          event: { outcome: { kind: 'cancelled', reason: 'one' } },
        },
        { sequence: '2', outcome_kind: null, outcome_reason: null, event: {} },
      ],
    );
  },
);

test(
  'DATA-1 an independent analyst can trace a refused admission without a fabricated receipt',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { database, client, context } = await reader(t, ['receipts']);
    const api = new WorkflowRequests(database);
    const held = await competingRequest(api, database, 'a');
    await competingRequest(api, database, 'b');
    await context.use(dataPlugin(() => true));
    const query = await context.data.postgres({ project: 'a', principal: 'observer' }, client);
    const read = async () =>
      query({ action: 'sql', exec: 'SELECT receipt, execution, refusals FROM receipts' });
    const rows = await read();
    assert.match(JSON.stringify(rows), new RegExp(held.focus));
    assert.ok(!JSON.stringify(rows).includes('private'));
    const result = await client.query(
      'SELECT receipt, execution, refusals FROM arcnexus_analytics.receipts',
    );
    assert.equal(result.rowCount, 1);
    const [{ receipt, execution, refusals }] = result.rows;
    assert.equal(receipt, held.background);
    assert.equal(execution, held.execution);
    assert.equal(refusals.length, 1);
    const [refused] = refusals;
    assert.equal(refused.request, held.focus);
    assert.equal(refused.command, 'task_plan');
    assert.equal(refused.revision, 'v1');
    assert.equal(refused.execution, held.execution);
    assert.equal(refused.state, 'running');
    assert.equal(refused.created, false);
    await assert.rejects(client.query('DELETE FROM arcnexus_coordination.admission_refusals'));
    await admitAfterRelease(api, held);
  },
);

async function competingRequest(
  api: WorkflowRequests,
  database: import('pg').Client,
  remote: string,
) {
  await seedProject(database, remote);
  const caller = { remote, principal: 'private' };
  const background = randomUUID(),
    focus = randomUUID(),
    execution = 'task-' + randomUUID();
  const owner = { remote, request: background, worker: randomUUID(), revision: 'v1' };
  const original = { command: 'architecture_update', activity: 'optimize' };
  const request = { command: 'task_plan', mode: 'recommend-objectives', focus: 'private inquiry' };
  await api.submit(caller, background, original, 'v1');
  assert.ok(await api.claim(owner));
  await api.bind(owner, background, execution);
  const before = await api.read(caller, background);
  await assert.rejects(api.submit(caller, focus, request, 'v1'), /busy/);
  assert.equal(await api.replay(caller, focus, request), undefined);
  assert.deepEqual(await api.submit(caller, background, original, 'v1'), before);
  return { caller, owner, background, focus, request, execution };
}

async function admitAfterRelease(
  api: WorkflowRequests,
  held: Awaited<ReturnType<typeof competingRequest>>,
) {
  const { owner, caller, focus, request } = held;
  await api.settle(owner, owner.request, { kind: 'cancelled', reason: 'Release the fixture' });
  assert.equal((await api.submit(caller, focus, request, 'v1')).state, 'queued');
}
