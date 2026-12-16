import type { Client } from 'pg';
import type { Relation } from './analytics.js';

const discovery = `
 SELECT c.relname AS name,obj_description(c.oid,'pg_class') AS meaning,
        json_agg(json_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
                 'meaning',coalesce(col_description(c.oid,a.attnum),replace(a.attname,'_',' '))) ORDER BY a.attnum) AS fields
 FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE c.relnamespace='arcnexus_analytics'::regnamespace AND c.relkind='v'
 AND c.relname<>'identity' AND has_table_privilege(c.oid,'SELECT') AND a.attnum>0 AND NOT a.attisdropped
 GROUP BY c.oid ORDER BY c.relname`;

/** Reject a mismatched login before exposing metadata or issuing an agent query. */
async function verifyProject(client: Client, project: string) {
  const { rows } = await client.query(`SELECT project FROM arcnexus_analytics.identity
 WHERE session_user=current_user AND current_setting('default_transaction_read_only')='on'`);
  if (rows.length !== 1 || rows[0].project !== project)
    throw new Error('Analytical project authority unavailable');
}

/** Discover logical fields through the authenticated login's own catalog visibility. */
export async function discoverRelations(client: Client, project: string) {
  await verifyProject(client, project);
  const { rows } = await client.query<Omit<Relation, 'relationships'>>(discovery);
  return rows.map((row) => ({
    ...row,
    relationships: rows.flatMap((other) => {
      if (other.name === row.name) return [];
      return ['run', 'execution', 'sequence', 'activation']
        .filter(
          (key) =>
            row.fields.some((f) => f.name === key) && other.fields.some((f) => f.name === key),
        )
        .map((key) => key + ' = ' + other.name + '.' + key);
    }),
  }));
}

/** Execute an admitted statement on a dedicated restricted connection and discard session changes. */
export async function readAnalytics(client: Client, project: string, text: string) {
  await client.query('BEGIN READ ONLY');
  try {
    await client.query('SET LOCAL search_path = pg_catalog, arcnexus_analytics');
    await verifyProject(client, project);
    const statement = { text, queryMode: 'extended' };
    return (await client.query(statement)).rows;
  } finally {
    await client.query('ROLLBACK');
  }
}
