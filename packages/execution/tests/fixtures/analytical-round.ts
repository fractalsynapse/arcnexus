import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { analyticalDatabase } from '../../../../apps/db/tests/fixtures/analyst.js';
import { Agent } from '../../../agent/src/index.js';
import {
  Coordination,
  hostedProjectCoordination,
  retainedEvidenceText,
} from '../../../coordination/src/index.js';
import { isolatedPostgresUrl, withDatabaseSession } from '../../../database/src/index.js';
import { Execution, HostTask, foregroundTools } from '../../src/index.js';
import { RoundConsumptionFixture } from './round-consumption.js';

export const postgresRound = { skip: !isolatedPostgresUrl };

/** Retain actual reports and model observations in a migrated project with restricted readers. */
export async function analyticalRound(t: TestContext) {
  const context = await analyticalDatabase(t);
  const project = 'https://github.com/example/' + randomUUID() + '.git';
  const fixture = new RoundConsumptionFixture(t, project, ['evidence']);
  await initialize(fixture.storage, project, context);
  bindAnalyst(t, fixture, project, context);
  const { database } = context.isolatedPostgres;
  const read = (path: string) =>
    withDatabaseSession(database, () => retainedEvidenceText(database, project, path));
  return Object.assign(fixture, { read });
}

function bindAnalyst(
  t: TestContext,
  fixture: RoundConsumptionFixture,
  project: string,
  context: Awaited<ReturnType<typeof analyticalDatabase>>,
) {
  const connectionString = context.isolatedPostgres.url;
  const agent = new Agent(fixture.architecture);
  t.mock.method(fixture, 'localExecution', () => {
    const coordination = hostedProjectCoordination({
      project,
      worker: 'controlled',
      connectionString,
    });
    const execution = new Execution(fixture.architecture, coordination, fixture.storage);
    const admit = execution.admit.bind(execution);
    t.mock.method(execution, 'admit', async (...args: Parameters<typeof admit>) => {
      const session = await admit(...args);
      if (session instanceof HostTask)
        session.config.projectTools = foregroundTools(
          session,
          agent,
          context.databaseSetup.openAnalyst,
        );
      return session;
    });
    return execution;
  });
}
async function initialize(
  storage: string,
  project: string,
  context: Awaited<ReturnType<typeof analyticalDatabase>>,
) {
  const seed = new Coordination(storage).admit(project, 'Initialize the refinement project');
  assert('record' in seed);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  await context.databaseSetup.cutover(storage, project);
}
