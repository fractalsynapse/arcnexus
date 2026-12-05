import { join } from 'node:path';
import { Client } from 'pg';
import { stagingOperations } from '../../../packages/architecture/src/index.js';
import { Coordination, Journal } from '../../../packages/coordination/src/index.js';
import { checkMatches, HostTask } from '../../../packages/execution/src/index.js';
import { hostedReady } from '../../../packages/foundation/src/runtime-image.js';
import { verifyPlatformDatabase } from '../../db/src/index.js';
import { openAssignedHost, type HostAssignment } from './startup.js';

async function verifyDatabase(connectionString: string) {
  const database = new Client({ connectionString });
  await database.connect();
  try {
    await verifyPlatformDatabase(database);
  } finally {
    await database.end();
  }
}

/** Bind preflight checks to local evidence without a hosted receipt writer. */
function preflightTask(assignment: HostAssignment) {
  const { capture, remote, storage, directory, target, runtime } = assignment;
  if (!assignment.merge || !target)
    throw new Error('Preflight requires a verified publisher binding');
  const subject = 'Hosted runtime preflight';
  const journal = new Coordination(storage).admit(remote, subject);
  if (!(journal instanceof Journal))
    throw new Error('Preflight evidence directory is already in use');
  const task = new HostTask(
    {
      capture,
      common: join(directory, '.git'),
      storage,
      runtime,
      base: target,
      fresh: true,
      executable: '/usr/local/bin/arcnexus',
      testStackSocket: process.env.ARC_HOST_TEST_STACK_SOCKET,
    },
    subject,
    journal,
  );
  task.worktree = directory;
  return task;
}

async function runPreflight(assignment: HostAssignment, signal: AbortSignal) {
  const { capture } = assignment;
  const acceptance = capture.project.checks?.acceptance;
  if (!acceptance?.length) throw new Error('Preflight requires captured acceptance checks');
  const ids = new Set([...acceptance, ...stagingOperations(capture)]);
  const task = preflightTask(assignment);
  try {
    for (const id of ids) {
      const result = await task.check(id, signal);
      console.log(JSON.stringify(result));
      if (!checkMatches(result)) throw new Error('Preflight check failed: ' + id);
    }
    task.journal.finish({ kind: 'satisfied' });
  } catch (error) {
    task.journal.finish({ kind: 'blocked', reason: String(error) });
    throw error;
  } finally {
    task.close();
  }
}

const { assignment, managed } = await openAssignedHost();
try {
  await verifyDatabase(assignment.connectionString);
  await runPreflight(assignment, managed.connection.signal);
  console.log(hostedReady);
} finally {
  await managed.close();
}
