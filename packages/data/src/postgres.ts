import type { DataScope } from './operation.js';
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
async function verifyScope(client: Client, scope: DataScope) {
  const { rows } = await client.query(`SELECT project, execution FROM arcnexus_analytics.identity
 WHERE session_user=current_user AND current_setting('default_transaction_read_only')='on'`);
  if (
    rows.length !== 1 ||
    rows[0].project !== scope.project ||
    rows[0].execution !== (scope.execution ?? null)
  )
    throw new Error('Analytical project authority unavailable');
}

/** Discover logical fields through the authenticated login's own catalog visibility. */
export async function discoverRelations(client: Client, scope: DataScope) {
  await verifyScope(client, scope);
  const { rows } = await client.query<Omit<Relation, 'relationships'>>(discovery);
  return rows.map((row) => ({
    ...row,
    relationships: ['run', 'execution', 'sequence', 'activation'].flatMap((key) => {
      if (!row.fields.some((f) => f.name === key)) return [];
      const related = rows
        .filter((other) => other !== row && other.fields.some((f) => f.name === key))
        .map((other) => other.name);
      return related.length ? [key + ' shared with ' + related.join(', ')] : [];
    }),
  }));
}

/** A statement reached PostgreSQL after both parser and identity checks. */
export class QueryFailure extends Error {
  readonly outcome: 'refused' | 'interrupted' | 'failed';

  /** Separate PostgreSQL cancellation and privilege enforcement from SQL evaluation errors. */
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });

    const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
    this.outcome = code === '42501' ? 'refused' : code === '57014' ? 'interrupted' : 'failed';
  }
}

// Reserve explicit aliases first, including ones that already look like generated names.
function projectionNames(fields: readonly { name: string }[]) {
  const reserved = new Set(fields.map((field) => field.name));
  const occurrences = new Map<string, number>();
  return fields.map(({ name }) => {
    let index = occurrences.get(name) ?? 0;
    let label = name;
    if (index) {
      do label = name + '_' + ++index;
      while (reserved.has(label));
      reserved.add(label);
    }
    occurrences.set(name, index || 1);
    return label;
  });
}

/** Execute an admitted statement on a dedicated restricted connection and discard session changes. */
export async function readAnalytics(client: Client, scope: DataScope, text: string) {
  await client.query('BEGIN READ ONLY');
  try {
    await client.query('SET LOCAL search_path = pg_catalog, arcnexus_analytics');
    await verifyScope(client, scope);
    const statement = { text, queryMode: 'extended', rowMode: 'array' as const };
    try {
      const { fields, rows } = await client.query<unknown[]>(statement);
      const names = projectionNames(fields);
      return rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
    } catch (cause) {
      throw new QueryFailure(cause);
    }
  } finally {
    await client.query('ROLLBACK');
  }
}
