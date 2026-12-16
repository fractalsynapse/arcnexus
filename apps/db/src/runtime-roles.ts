import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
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
  await database.query('BEGIN');
  try {
    await database.query("SELECT pg_advisory_xact_lock(hashtext('arcnexus/roles')::bigint)");
    for (const role of configured)
      await setPassword(database, role, readSecret(process.env[roles[role].secret]!));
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
) {
  const user = 'analyst_' + randomUUID().replaceAll('-', '');
  const password = randomUUID();
  await database.query('BEGIN');
  try {
    await database.query(`CREATE ROLE ${user} LOGIN NOINHERIT PASSWORD '${password}'`);
    await database.query(`ALTER ROLE ${user} SET default_transaction_read_only=on`);
    await database.query(
      'INSERT INTO arcnexus_analytics.principals(role_id,project) VALUES ($1::regrole::oid,$2)',
      [user, project],
    );
    await database.query('GRANT USAGE ON SCHEMA arcnexus_analytics TO ' + user);
    await grantViews(database, user, relations);
    await database.query('COMMIT');
    return { user, password };
  } catch (error) {
    await database.query('ROLLBACK');
    throw error;
  }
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
