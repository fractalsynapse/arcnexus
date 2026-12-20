import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Client } from 'pg';
import { artifactDigest, insertArtifact } from './artifacts.js';
import { projectJournals } from './retired-discovery.js';

/** Move the registered SQLite artifacts into the destination verified during cutover. */
export async function importCutoverArtifacts(
  native: DatabaseSync,
  database: Client,
  storage: string,
  project: string,
) {
  const root = await realpath(storage);
  const digests: Record<string, string> = {};
  const table = native.prepare("SELECT name FROM sqlite_schema WHERE name='artifacts'").get();
  const blob = table && native.prepare('SELECT contents FROM artifacts WHERE reference=?');
  const paths = native
    .prepare(
      `SELECT DISTINCT json_extract(content, '$.artifact') AS reference, runs.task_id AS execution
     FROM events JOIN runs ON runs.id=events.run WHERE json_type(content, '$.artifact')='text'
     ORDER BY reference`,
    )
    .iterate();
  for (const { reference, execution } of paths) {
    const path = String(reference);
    const available = blob?.get(path)?.contents;
    const bytes =
      available instanceof Uint8Array ? Buffer.from(available) : await legacyBytes(root, path);
    digests[path] = await recordBytes(database, project, path, String(execution), bytes);
  }
  return digests;
}

/** Backfill a hosted project's registered legacy evidence without changing its journal. */
export async function importHostedArtifacts(database: Client, storage: string, project: string) {
  const root = await realpath(storage);
  const { rows } = await database.query<{ reference: string; execution: string }>(
    `SELECT DISTINCT e.content::jsonb->>'artifact' AS reference, r.task_id AS execution
     FROM arcnexus_coordination.events e
     JOIN arcnexus_coordination.runs r ON r.project=e.project AND r.id=e.run
     WHERE e.project IN ${projectJournals} AND r.active=0 AND r.task_id IS NOT NULL
       AND jsonb_typeof(e.content::jsonb->'artifact')='string'
       AND NOT EXISTS (SELECT 1 FROM arcnexus_coordination.artifacts a
         WHERE a.project=$1 AND a.reference=e.content::jsonb->>'artifact')
     ORDER BY reference`,
    [project],
  );
  const missing: string[] = [];
  for (const { reference, execution } of rows) {
    try {
      await recordBytes(
        database,
        project,
        reference,
        execution,
        await legacyBytes(root, reference),
      );
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      missing.push(reference);
    }
  }
  return { imported: rows.length - missing.length, missing };
}

async function legacyBytes(root: string, reference: string) {
  const actual = await realpath(reference);
  const location = relative(root, actual);
  if (
    !isAbsolute(reference) ||
    !location ||
    location === '..' ||
    location.startsWith('..' + sep) ||
    !(await stat(actual)).isFile()
  )
    throw new Error('Recorded artifact is outside retained storage: ' + reference);
  return readFile(actual);
}

async function recordBytes(
  database: Client,
  project: string,
  reference: string,
  execution: string,
  bytes: Buffer,
) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  const written = await database.query(insertArtifact, [
    project,
    reference,
    execution,
    digest,
    bytes.toString('base64'),
    isUtf8(bytes) && !bytes.includes(0) ? 'true' : 'false',
  ]);
  if (!written.rowCount) {
    const { rows } = await database.query<{ digest: string }>(artifactDigest, [project, reference]);
    if (rows[0]?.digest !== digest)
      throw new Error('Retained artifact bytes changed: ' + reference);
  }
  return digest;
}
