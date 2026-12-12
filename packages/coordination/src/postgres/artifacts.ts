import type { Client, QueryResultRow } from 'pg';
import { executionJournal } from './retired-discovery.js';
export interface HistoryDatabase {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values: (string | null)[],
  ): Promise<{ rows: Row[] }>;
}

/** Store immutable run artifacts independently of the worker's filesystem. */
export const evidenceArtifactsMigration = {
  id: 'coordination/evidence-artifacts',
  sql: `
    CREATE TABLE arcnexus_coordination.artifacts (
      project text NOT NULL,
      reference text NOT NULL,
      execution text NOT NULL,
      digest text NOT NULL,
      contents bytea NOT NULL,
      text_content boolean NOT NULL,
      PRIMARY KEY (project, reference)
    );
  `,
};

export const insertArtifact = `
  INSERT INTO arcnexus_coordination.artifacts (project,reference,execution,digest,contents,text_content)
  VALUES ($1,$2,$3,$4,decode($5,'base64'),$6::boolean)
  ON CONFLICT (project,reference) DO NOTHING
  RETURNING digest
`;

export const artifactDigest = `
  SELECT digest FROM arcnexus_coordination.artifacts WHERE project=$1 AND reference=$2
`;

export const artifactBytes = `
  SELECT encode(contents,'base64') AS base64
  FROM arcnexus_coordination.artifacts WHERE project=$1 AND reference=$2
`;

export async function storedArtifactText(database: Client, project: string, reference: string) {
  const { rows } = await database.query<{ base64: string }>(artifactBytes, [project, reference]);
  const row = rows[0];
  if (row) return Buffer.from(row.base64, 'base64').toString('utf8');
}

/** Resolve the registered artifact bytes by journal identity without a storage path. */
export async function readStoredArtifact(
  database: HistoryDatabase,
  project: string | undefined,
  selection: { sequence: string; execution: string; offset?: string; length?: string },
) {
  const { execution, sequence, offset, length } = selection;
  const { rows } = await database.query(
    `SELECT a.digest, octet_length(a.contents)::text AS size,
       encode(substring(a.contents FROM (COALESCE($4::integer,0) + 1)
         FOR COALESCE($5::integer,octet_length(a.contents))), 'base64') AS base64
     FROM arcnexus_coordination.events e
     JOIN arcnexus_coordination.runs r ON r.project=e.project AND r.id=e.run
     JOIN arcnexus_coordination.artifacts a ON a.project=$1 AND a.execution=r.task_id
       AND a.reference=e.content::jsonb->>'artifact'
     WHERE e.project=(${executionJournal}) AND r.task_id=$2 AND e.id=$3`,
    [project ?? null, execution, sequence, offset ?? null, length ?? null],
  );
  if (!rows[0]) throw new Error('Recorded artifact is unavailable in this project');
  return rows[0];
}
