import { projectFixture } from '../../../cli/tests/fixtures/project.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Client } from 'pg';
import { Context } from 'cordis';
import { openPlatform } from '../../../../packages/platform/src/index.js';
import { databaseSetupPlugin } from '../../../db/src/index.js';
import { createProject } from './project.js';

export const hostedDatabase = process.env.ARC_TEST_DATABASE_URL;
const url = hostedDatabase;

export async function hostedFixture(
  t: TestContext,
  withAgent = false,
  withEvidence = false,
  hosted = false,
) {
  const root = mkdtempSync(join(tmpdir(), 'arc-platform-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repository = 'https://github.com/arcnexus-fixtures/' + randomUUID() + '.git';
  const directory = withAgent ? projectFixture(repository) : join(root, 'project');
  if (withAgent) t.after(() => rmSync(directory, { recursive: true, force: true }));
  else {
    mkdirSync(directory);
    createProject(directory, repository);
  }
  const token = randomUUID();
  const file = bindings(root, directory, repository, hosted, withEvidence);
  const database = await hostedConnection(t);
  const setup = new Context();
  await setup.use(databaseSetupPlugin(database));
  await setup.databaseSetup.migrate();
  const platform = await openPlatform({ database, file, token });
  return { token, platform, repository, directory, root, database, file };
}

export async function hostedConnection(t: TestContext) {
  const database = new Client({ connectionString: url });
  await database.connect();
  t.after(() => database.end());
  return database;
}

export async function append(
  repository: string,
  execution: string,
  sequence: number,
  message: string,
  detail?: object,
  run = 1,
  active = 1,
) {
  const writer = new Client({ connectionString: url });
  await writer.connect();
  try {
    await writer.query('BEGIN');
    await writer.query(
      'INSERT INTO arcnexus_coordination.runs (project,id,goal_id,task_id,goal,active) VALUES ($1,$2,$3,$3,$3,$4) ON CONFLICT DO NOTHING',
      [repository, run, execution, active],
    );
    await writer.query(
      'INSERT INTO arcnexus_coordination.events (project,id,run,content) VALUES ($1,$2,$3,$4)',
      [repository, sequence, run, JSON.stringify({ message, ...detail })],
    );
    await writer.query('COMMIT');
  } finally {
    await writer.end();
  }
}

/** Enable hosted commands only for tests that need an assigned provider. */
function bindings(
  root: string,
  directory: string,
  repository: string,
  hosted: boolean,
  withEvidence: boolean,
) {
  const file = join(root, 'bindings.json');
  writeFileSync(
    file,
    JSON.stringify({
      operator: randomUUID(),
      projects: [
        {
          directory,
          remote: repository,
          ...(hosted && { hosted }),
          ...(withEvidence && { evidence: root }),
        },
      ],
    }),
  );
  return file;
}
