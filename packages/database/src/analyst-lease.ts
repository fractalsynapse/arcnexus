import type { Client } from 'pg';
export const roleLock = "pg_advisory_xact_lock(hashtext('arcnexus/roles')::bigint)";
export const lockRuntimeRoles = 'SELECT ' + roleLock;
const schema = 'arcnexus_analytics';
export const restrictReaders =
  'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA arcnexus_analytics FROM PUBLIC;';

/** Portable dumps omit ACLs. Reinstate the migration's denial before granting any runtime access. */
export async function restrictRestoredReaders(database: Client) {
  await database.query(restrictReaders);
  const result = await database.query(
    'SELECT EXISTS(SELECT FROM arcnexus_analytics.principals) AS leased',
  );
  if (result.rows[0].leased) throw new Error('Archive contains nonportable analytical logins');
}

const functions = ['reader_claim', 'open_reader', 'close_reader'];

/** Only the Host gets the claim-bound functions. Setup functions remain private. */
export async function grantAnalystHost(database: Client, role: string) {
  const identifier = database.escapeIdentifier(role);
  await database.query(`${lockRuntimeRoles};
 GRANT USAGE ON SCHEMA ${schema} TO ${identifier};
 GRANT EXECUTE ON FUNCTION ${functions.map((name) => schema + '.' + name).join(', ')} TO ${identifier};`);
}
