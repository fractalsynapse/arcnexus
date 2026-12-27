import { concurrencySettings } from './concurrency.js';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import type { z } from 'zod';
import { importSchema, type projectSchema, revisionSchema } from './schema.js';

export const agentCapacityChannel = 'arc_agent_capacity';

/** Read only the project limit from a trusted worker connection. */
export async function projectAgentLimit(client: Client, remote: string) {
  const { rows } = await client.query<{ agent_concurrency: string }>(
    'SELECT agent_concurrency FROM arcnexus_catalog.project_limits WHERE remote=$1',
    [remote],
  );
  return concurrencySettings.parse({ agentConcurrency: Number(rows[0]?.agent_concurrency ?? 1) })
    .agentConcurrency;
}

type Project = z.output<typeof projectSchema>;
export type ImportProject = z.output<typeof importSchema>;
export type VerifiedRepository = { revision: string; credential?: string };
export type VerifyRepository = (
  repository: ImportProject,
  operator: string,
  currentRevision?: string,
) => Promise<VerifiedRepository>;

/** Preserve verified project identities independently of their selection lifecycle. */
export class Catalog {
  /** Run provider verification before recording a new binding. */
  constructor(
    private readonly database: Client,
    private readonly verify: VerifyRepository,
  ) {}

  /** Return the projects the operator can currently select. */
  async list(operator: string) {
    const { rows } = await this.database.query<Project>(
      'SELECT id, remote, revision FROM arcnexus_catalog.projects WHERE operator = $1 AND NOT retired ORDER BY remote',
      [operator],
    );
    return rows;
  }

  /** Resolve restricted binding metadata without exposing credentials or retired projects. */
  async resolve(operator: string, id: string) {
    const { rows } = await this.database.query<Project>(
      'SELECT id, remote, revision FROM arcnexus_catalog.projects WHERE operator = $1 AND id = $2 AND NOT retired',
      [operator, id],
    );
    return rows[0];
  }

  /** Resolve the repository from the operator's live selection inside the same statement. */
  async agentConcurrency(operator: string, id: string, value?: number) {
    const requested =
      value === undefined ? undefined : concurrencySettings.parse({ agentConcurrency: value });
    const project =
      'SELECT remote FROM arcnexus_catalog.projects WHERE operator=$1 AND id=$2 AND NOT retired';
    const operation = requested
      ? `
      INSERT INTO arcnexus_catalog.project_limits(remote,agent_concurrency)
        SELECT remote,$3::bigint FROM selected
      ON CONFLICT(remote) DO UPDATE SET agent_concurrency=excluded.agent_concurrency
      RETURNING remote,agent_concurrency,pg_notify('${agentCapacityChannel}',encode(sha256(convert_to(remote,'UTF8')),'hex'))`
      : 'SELECT remote,COALESCE(agent_concurrency,1) AS agent_concurrency FROM selected LEFT JOIN arcnexus_catalog.project_limits USING(remote)';
    const { rows } = await this.database.query<{ agent_concurrency: string }>(
      'WITH selected AS (' + project + ') ' + operation,
      requested ? [operator, id, requested.agentConcurrency] : [operator, id],
    );
    if (!rows[0]) throw Error('Project unavailable');
    return concurrencySettings.parse({ agentConcurrency: Number(rows[0].agent_concurrency) });
  }

  /** Read the saved source selection. A missing preference allows the repository default. */
  async documentationDirectories(operator: string, id: string) {
    const { rows } = await this.database.query<{ directories: string[] | null }>(
      'SELECT documentation_directories AS directories FROM arcnexus_catalog.projects WHERE operator=$1 AND id=$2 AND NOT retired',
      [operator, id],
    );
    return rows[0]?.directories ?? undefined;
  }

  /** Change source selection only if the authenticated project still uses the validated revision. */
  async saveDocumentationDirectories(
    operator: string,
    id: string,
    revision: string,
    directories: string[],
  ) {
    const { rowCount } = await this.database.query(
      'UPDATE arcnexus_catalog.projects SET documentation_directories=$4::jsonb WHERE operator=$1 AND id=$2 AND revision=$3 AND NOT retired',
      [operator, id, revision, JSON.stringify(directories)],
    );
    if (!rowCount)
      throw new Error('Project revision changed. Reopen project settings before saving.');
  }

  /** Test the configured path without changing the selected revision. */
  async probe(operator: string, id: string) {
    const project = await this.binding(operator, id);
    if (!project) throw new Error('Project unavailable');
    try {
      const observed = await this.verify(
        { remote: project.remote, credential: project.credential ?? undefined },
        operator,
      );
      return { reachable: true, revision: revisionSchema.parse(observed.revision) } as const;
    } catch {
      return {
        reachable: false,
        diagnostic: 'Repository verification failed for this project binding.',
      } as const;
    }
  }

  /** Verify repository access, then create or restore its selection record. */
  async add(operator: string, input: ImportProject) {
    const repository = importSchema.parse(input);
    const verified = await this.verify(repository, operator);
    const revision = revisionSchema.parse(verified.revision);
    const { rows } = await this.database.query<Project>(
      `INSERT INTO arcnexus_catalog.projects (id, operator, remote, credential, revision)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (operator, remote) DO UPDATE SET retired = false,
          revision = EXCLUDED.revision, credential = EXCLUDED.credential
       WHERE arcnexus_catalog.projects.retired
       RETURNING id, remote, revision`,
      [randomUUID(), operator, repository.remote, verified.credential ?? null, revision],
    );
    if (rows[0]) return rows[0];
    const existing = await this.database.query<Project>(
      'SELECT id, remote, revision FROM arcnexus_catalog.projects WHERE operator=$1 AND remote=$2 AND revision=$3 AND NOT retired',
      [operator, repository.remote, revision],
    );
    if (!existing.rows[0]) throw new Error('Project import requires a revision refresh');
    return existing.rows[0];
  }

  /** Verify the new revision and compare-and-set the selected project's last observed revision. */
  async refresh(operator: string, id: string, expectedRevision: string) {
    const project = await this.binding(operator, id);
    if (!project || project.revision !== expectedRevision)
      throw new Error('Project revision changed');
    const verified = await this.verify(
      { remote: project.remote, credential: project.credential ?? undefined },
      operator,
      expectedRevision,
    );
    const revision = revisionSchema.parse(verified.revision);
    const saved = await this.database.query<Project>(
      `UPDATE arcnexus_catalog.projects SET revision=$4, credential=$5
       WHERE operator=$1 AND id=$2 AND revision=$3 AND NOT retired RETURNING id,remote,revision`,
      [operator, id, expectedRevision, revision, verified.credential ?? null],
    );
    if (!saved.rows[0]) throw new Error('Project revision changed');
    return saved.rows[0];
  }

  /** Read the trusted provider binding without exposing it to callers. */
  private async binding(operator: string, id: string) {
    const { rows } = await this.database.query<Project & { credential: string | null }>(
      'SELECT id, remote, revision, credential FROM arcnexus_catalog.projects WHERE operator=$1 AND id=$2 AND NOT retired',
      [operator, id],
    );
    return rows[0];
  }

  /** Retire the selection and preserve the project identifier and evidence correlation. */
  async remove(operator: string, id: string) {
    const { rows } = await this.database.query<Project>(
      `UPDATE arcnexus_catalog.projects SET retired = true
       WHERE operator = $1 AND id = $2 AND NOT retired RETURNING id, remote, revision`,
      [operator, id],
    );
    if (!rows[0]) throw new Error('Project unavailable');
    return rows[0];
  }
}
