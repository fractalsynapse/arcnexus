import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import { databaseSetupPlugin } from '../../../../apps/db/src/index.js';
import { Coordination, Journal, WorkflowRequests } from '../../src/index.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['postgresql'] } as const;

/**
 * Earliest CO-29/CO-32 regression: real admission precedes capability discovery.
 * No speculative TypeScript method signature or fake persistence supplies the red.
 * Later fencing and recovery assertions require the published implementation shape.
 */
test('CO-29 admitted PostgreSQL receipt exposes required-check persistence', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  assert(url, 'SETUP: operator must supply isolated PostgreSQL; absence is not behavioral red');
  const directory = mkdtempSync(join(tmpdir(), 'arc-required-check-'));
  const database = new Client({ connectionString: url });
  t.after(async () => {
    await database.end();
    rmSync(directory, { recursive: true, force: true });
  });
  await database.connect();
  const requests = await admit(database, directory);
  assert(
    'completeRequiredCheck' in requests && typeof requests.completeRequiredCheck === 'function',
    'CO-29: real admitted receipt requires public fenced required-check completion',
  );
  assert(
    'requiredChecks' in requests && typeof requests.requiredChecks === 'function',
    'CO-29: required-check results require public retained reads',
  );
});

/** Exercise real migration, verified cutover and public fenced receipt admission before assertions. */
async function admit(database: Client, directory: string) {
  const context = new Context();
  await context.use(databaseSetupPlugin(database));
  await context.databaseSetup.migrate();
  const project = 'https://example.invalid/' + randomUUID() + '.git';
  const seed = new Coordination(directory).admit(project, 'Seed required-check project');
  assert(seed instanceof Journal);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  await context.databaseSetup.cutover(directory, project);
  const requests = new WorkflowRequests(database);
  const caller = { remote: project, principal: 'isolated-test-operator' };
  const id = randomUUID();
  const request = { command: 'task_run', goal: 'Required-check persistence regression' };
  const revision = 'required-check-test-candidate';
  await requests.submit(caller, id, request, revision);
  assert.equal(
    (await requests.claim({ remote: project, request: id, worker: id, revision }))?.id,
    id,
  );
  const receipt = await requests.read(caller, id);
  assert.equal(receipt.id, id);
  assert.deepEqual(receipt.request, request);
  assert.equal(receipt.state, 'running');
  return requests;
}
