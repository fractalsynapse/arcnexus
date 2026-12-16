import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { readSecret } from '../../../packages/platform/src/index.js';

const roles = {
  arc_api: {
    secret: 'ARC_API_DB_PASSWORD_FILE',
    grants: `
      GRANT USAGE ON SCHEMA arcnexus_platform TO arc_api;
      GRANT SELECT ON arcnexus_platform.migrations TO arc_api;
      GRANT SELECT, INSERT, UPDATE ON arcnexus_platform.ui_preferences TO arc_api;
      GRANT USAGE ON SCHEMA arcnexus_capacity, arcnexus_catalog, arcnexus_coordination TO arc_api;
      GRANT SELECT, INSERT, UPDATE ON arcnexus_catalog.projects TO arc_api;
      GRANT SELECT, INSERT, DELETE ON arcnexus_capacity.registration_codes TO arc_api;
      GRANT SELECT, INSERT, UPDATE ON arcnexus_capacity.providers TO arc_api;
      GRANT SELECT ON arcnexus_coordination.runs, arcnexus_coordination.events,
        arcnexus_coordination.hosted_projects, arcnexus_coordination.pending_staging,
        arcnexus_coordination.staging_barriers, arcnexus_coordination.artifacts TO arc_api;
      GRANT SELECT, INSERT, UPDATE ON arcnexus_coordination.workflow_requests TO arc_api;
      GRANT UPDATE (publisher_dispatched, native_dispatch) ON arcnexus_coordination.pending_staging TO arc_api;
    `,
  },
  arc_mcp: {
    secret: 'ARC_MCP_DB_PASSWORD_FILE',
    grants: `
      GRANT USAGE ON SCHEMA arcnexus_platform TO arc_mcp;
      GRANT SELECT ON arcnexus_platform.migrations TO arc_mcp;
      GRANT USAGE ON SCHEMA arcnexus_catalog, arcnexus_coordination, arcnexus_capacity TO arc_mcp;
      GRANT SELECT (id, operator, state) ON arcnexus_capacity.providers TO arc_mcp;
      GRANT SELECT, INSERT, UPDATE ON arcnexus_catalog.projects TO arc_mcp;
      GRANT SELECT ON arcnexus_coordination.runs, arcnexus_coordination.events,
        arcnexus_coordination.hosted_projects, arcnexus_coordination.pending_staging,
        arcnexus_coordination.staging_barriers, arcnexus_coordination.artifacts TO arc_mcp;
      GRANT SELECT, INSERT, UPDATE ON arcnexus_coordination.workflow_requests TO arc_mcp;
    `,
  },
  arc_host: {
    secret: 'ARC_HOST_DB_PASSWORD_FILE',
    grants: `
      GRANT USAGE ON SCHEMA arcnexus_platform, arcnexus_coordination TO arc_host;
      GRANT SELECT ON arcnexus_platform.migrations, arcnexus_coordination.hosted_projects TO arc_host;
      GRANT SELECT, INSERT, UPDATE
        ON arcnexus_coordination.runs, arcnexus_coordination.rounds, arcnexus_coordination.events,
           arcnexus_coordination.workflow_requests TO arc_host;
      GRANT SELECT, INSERT, DELETE ON arcnexus_coordination.pending_staging TO arc_host;
      GRANT SELECT, INSERT ON arcnexus_coordination.artifacts TO arc_host;
      GRANT SELECT, INSERT, UPDATE, DELETE ON arcnexus_coordination.staging_barriers TO arc_host;
    `,
  },
} as const;

type Role = keyof typeof roles;

async function setPassword(database: Client, role: Role, password: string) {
  const exists = await database.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  if (!exists.rowCount) await database.query('CREATE ROLE ' + role);
  const { rows } = await database.query<{ password: string }>(
    'SELECT quote_literal($1) AS password',
    [password],
  );
  await database.query('ALTER ROLE ' + role + ' LOGIN PASSWORD ' + rows[0]!.password);
  await database.query(roles[role].grants);
}

/** Provision named runtime roles under one isolated setup transaction. */
export async function configureRuntimeRoles(database: Client) {
  const configured = (Object.keys(roles) as Role[]).filter(
    (role) => process.env[roles[role].secret],
  );
  if (!configured.length) return;
  await roleChange(database, async () => {
    for (const role of configured)
      await setPassword(database, role, readSecret(process.env[roles[role].secret]!));
  });
}

// A transaction lock cannot separate overlapping transactions on the same setup connection.
const pending = new WeakMap<Client, Promise<void>>();

function roleChange(database: Client, change: () => Promise<void>) {
  const previous = pending.get(database) ?? Promise.resolve();
  const result = previous.then(() => roleTransaction(database, change));
  pending.set(
    database,
    result.catch(() => {}),
  );
  return result;
}

async function roleTransaction(database: Client, change: () => Promise<void>) {
  await database.query('BEGIN');
  try {
    await database.query("SELECT pg_advisory_xact_lock(hashtext('arcnexus/roles')::bigint)");
    await change();
    await database.query('COMMIT');
  } catch (error) {
    await database.query('ROLLBACK');
    throw error;
  }
}

/** Provision a distinct login for an approved project and view set using setup privileges. */
export async function provisionAnalyst(
  database: Client,
  project: string,
  relations: readonly string[],
  execution?: string,
) {
  const views = [...new Set(relations)];
  const history = 'execution_history';
  const scoped = views.includes(history);
  if (
    execution === undefined
      ? scoped
      : !execution?.trim() || !scoped || views.some((name) => name !== history)
  )
    throw new Error('Execution history requires a dedicated execution-scoped login');
  const user = 'analyst_' + randomUUID().replaceAll('-', '');
  const password = randomUUID();
  await roleChange(database, async () => {
    await database.query(`CREATE ROLE ${user} LOGIN NOINHERIT PASSWORD '${password}'`);
    await database.query(`ALTER ROLE ${user} SET default_transaction_read_only=on`);
    await database.query(
      'INSERT INTO arcnexus_analytics.principals(role_id,project,execution) VALUES ($1::regrole::oid,$2,$3)',
      [user, project, execution],
    );
    await database.query('GRANT USAGE ON SCHEMA arcnexus_analytics TO ' + user);
    await grantViews(database, user, views);
  });
  return { user, password };
}

/** Revoke only mapped analytical grants. Unexpected dependencies prevent removal. */
export async function retireAnalyst(database: Client, user: string) {
  if (!/^analyst_[a-f0-9]+$/.test(user)) throw new Error('Invalid analyst');
  await roleChange(database, async () => {
    const result = await database.query(
      'DELETE FROM arcnexus_analytics.principals WHERE role_id=to_regrole($1)::oid',
      [user],
    );
    if (!result.rowCount) return;
    const role = database.escapeIdentifier(user);
    await database.query('REVOKE SELECT ON ALL TABLES IN SCHEMA arcnexus_analytics FROM ' + role);
    await database.query('REVOKE USAGE ON SCHEMA arcnexus_analytics FROM ' + role);
    await database.query('DROP ROLE ' + role);
  });
}

async function grantViews(database: Client, user: string, relations: readonly string[]) {
  for (const name of ['identity', ...relations]) {
    const available = await database.query(
      "SELECT 1 FROM pg_views WHERE schemaname='arcnexus_analytics' AND viewname=$1",
      [name],
    );
    if (!available.rowCount) throw new Error('Unknown analytical view: ' + name);
    await database.query(
      'GRANT SELECT ON arcnexus_analytics.' + database.escapeIdentifier(name) + ' TO ' + user,
    );
  }
}

/** Keep provisioning credentials on the setup side and return only the dedicated reader. */
export async function openAnalyst(
  database: Client,
  project: string,
  relations: readonly string[],
  execution?: string,
) {
  const { host, port, ssl } = database;
  const login = await provisionAnalyst(database, project, relations, execution);
  let client: Client | undefined;
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      try {
        await client?.end();
      } finally {
        await retireAnalyst(database, login.user);
      }
    })());
  try {
    client = new Client({ host, port, ssl, database: database.database, ...login });
    client.on('error', () => void close().catch(() => undefined));
    await client.connect();
    if ((await client.query('SELECT session_user AS role')).rows[0]?.role !== login.user)
      throw new Error('Unexpected analyst identity');
    return { client, close };
  } catch (error) {
    await close();
    throw error;
  }
}
