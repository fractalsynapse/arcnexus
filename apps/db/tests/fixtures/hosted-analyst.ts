import { lockRuntimeRoles } from '../../../../packages/database/src/index.js';
import { Client } from 'pg';
import { Context } from 'cordis';
import type { TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { WorkflowRequests } from '../../../../packages/coordination/src/index.js';
import { databaseSetupPlugin } from '../../src/index.js';
import { analyticalDatabase } from './analyst.js';
import { nativeActivity } from '../../../../packages/architecture/tests/fixtures/activity.js';
export async function setup(
  t: TestContext,
  options: Parameters<typeof nativeActivity>[1] = {
    commands: [],
    resources: ['execution_history'],
  },
  shared?: Context,
  architect = false,
) {
  const context = shared ?? (await analyticalDatabase(t));
  const database = shared
    ? await shared.isolatedPostgres.connectPeer()
    : context.isolatedPostgres.database;
  const selection = nativeActivity(t, options, 'https://example.com/' + randomUUID() + '.git');
  const { remote, revision } = selection.authority.source;
  const caller = { remote, principal: 'operator' };
  const owner = { remote, revision, worker: randomUUID(), request: randomUUID() };
  await seedProject(database, remote);
  const requests = new WorkflowRequests(database);
  await requests.submit(
    caller,
    owner.request,
    architect ? { command: 'architecture_update' } : { command: 'task_run', goal: 'test' },
    revision,
  );
  const credentials = await restrictedHost(database, context.isolatedPostgres.url);
  return { ...credentials, owner, selection, caller, requests, database };
}

async function restrictedHost(database: Client, url: string) {
  const context = new Context();
  await context.use(databaseSetupPlugin(database));
  const role = 'test_' + randomUUID().replaceAll('-', '');
  const password = randomUUID();
  await database.query('CREATE ROLE ' + role + " LOGIN PASSWORD '" + password + "'");
  const target = new URL(url);
  target.username = role;
  target.password = password;
  const host = new Client({ connectionString: target.href });
  try {
    await context.databaseSetup.grantAnalystHost(role);
    await host.connect();
    return { host, role, hostURL: target.href };
  } catch (error) {
    await cleanup({ database, role, host });
    throw error;
  }
}

export type Fixture = Awaited<ReturnType<typeof setup>>;
export async function cleanup({
  database,
  role,
  host,
}: Pick<Fixture, 'database' | 'host' | 'role'>) {
  await host.end();
  await database.query(lockRuntimeRoles + '; DROP OWNED BY ' + role + '; DROP ROLE ' + role);
}

export function activityTask(assignment: unknown, goal: string) {
  return { assignment, goal, milestone: 'proof', acceptance: [goal], evidence: [] };
}

export async function seedProject(database: Client, remote: string) {
  await database.query("INSERT INTO arcnexus_coordination.sqlite_imports VALUES ($1,'fixture')", [
    remote,
  ]);
  await database.query(
    "INSERT INTO arcnexus_coordination.hosted_projects VALUES ($1,'fixture','{}')",
    [remote],
  );
}
