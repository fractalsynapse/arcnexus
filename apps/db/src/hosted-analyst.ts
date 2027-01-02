import { executionRelations } from '../../../packages/data/src/index.js';
import { withDatabaseSession } from '../../../packages/database/src/index.js';
import type { Context } from 'cordis';
import { isDeepStrictEqual } from 'node:util';
import type { Client } from 'pg';
import type {
  ActivityAuthority,
  ActivitySelection,
} from '../../../packages/architecture/src/index.js';
import { connectAnalyst, type AnalystLogin } from './runtime-roles.js';

interface Assignment {
  request: string;
  worker: string;
  remote: string;
  revision: string;
}

type Selection = ActivitySelection & { authority: ActivityAuthority; documents?: boolean };

declare module 'cordis' {
  interface Context {
    hostedAnalyst: { bind(selection: Selection, review?: string): ReturnType<typeof bind> };
  }
}

/** Resolve principal and task from the live claim. The caller can only narrow to an approved activity. */
async function bind(
  database: Client,
  assignment: Assignment,
  selection: Selection,
  review?: string,
) {
  const { authority, component, activity } = selection;
  const { remote, revision, worker, request } = assignment;
  if (authority.source.remote !== remote || authority.source.revision !== revision)
    throw new Error('Analytical authority differs from assignment');
  const { resources } = authority.inspect(component, activity, selection.documents).grants;
  const claim = [request, worker, remote, revision];
  const current = () => withDatabaseSession(database, () => readClaim(database, claim));
  const { principal, execution: task, version } = await current();
  const validate = () => current().then((next) => requireVersion(version, next.version));
  const execution = resources.some((name) => executionRelations.includes(name)) ? task : undefined;
  const scope = Object.freeze({ principal, project: remote, execution });
  async function openAnalyst(project: string, views: readonly string[], id?: string) {
    if (
      project !== remote ||
      execution !== id ||
      !resources.length ||
      !isDeepStrictEqual(resources, views)
    )
      throw new Error('Analytical authority differs from activity');
    return lease(database, [...claim, version, review ?? execution, resources]);
  }
  return { scope, openAnalyst, validate };
}

/** Mount only the reader boundary on the Host's ordinary database connection. */
export function hostedAnalystPlugin(database: Client, assignment: Assignment) {
  const { request, worker, remote, revision } = assignment;
  return {
    apply(context: Context) {
      context.provide('hostedAnalyst', {
        bind: (selection, review) =>
          bind(database, { request, worker, remote, revision }, selection, review),
      });
    },
  };
}

async function readClaim(database: Client, claim: string[]) {
  const result = await database.query<{ principal: string; execution: string; version: string }>(
    'SELECT * FROM arcnexus_analytics.reader_claim($1,$2,$3,$4)',
    claim,
  );
  return result.rows[0]!;
}

async function lease(database: Client, parameters: unknown[]) {
  const result = await withDatabaseSession(database, () =>
    database.query<AnalystLogin>(
      'SELECT * FROM arcnexus_analytics.open_reader($1,$2,$3,$4,$5,$6,$7)',
      parameters,
    ),
  );
  const login = result.rows[0]!;
  return connectAnalyst(database, login, async () => {
    await withDatabaseSession(database, () =>
      database.query('SELECT arcnexus_analytics.close_reader($1,$2)', [parameters[0], login.user]),
    );
  });
}

function requireVersion(version: string, actual: string) {
  if (actual !== version) throw new Error('Stale analytical claim');
}
