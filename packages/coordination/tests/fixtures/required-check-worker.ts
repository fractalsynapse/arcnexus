import assert from 'node:assert/strict';
import { Client } from 'pg';
import { Journal, WorkflowRequests, hostedProjectCoordination } from '../../src/index.js';
import { assignment, requiredChecks } from './required-check.js';

/** Hold a real hosted writer after acknowledged and unresolved contributions until killed. */
async function run() {
  const [url, remote, worker, request] = process.argv.slice(2);
  assert(url && remote && worker && request);
  const owner = { remote, worker, request };
  const database = new Client({ connectionString: url });
  await database.connect();
  const requests = new WorkflowRequests(database);
  assert.equal(
    (await requests.claim({ ...owner, revision: 'required-check-test-candidate' }))?.id,
    request,
  );
  const coordination = hostedProjectCoordination({
    project: remote,
    worker,
    request,
    connectionString: url,
  });
  const journal = coordination.admit(
    remote,
    'Exclusive required-check parent',
    true,
    coordination.receiptScope(),
  );
  assert(journal instanceof Journal);
  await requests.bind(owner, request, journal.taskID);
  await contribute(requests, owner, journal);
}

/** Commit a child result, leave a second check uncertain and expose the precise crash window. */
async function contribute(
  requests: WorkflowRequests,
  owner: { remote: string; worker: string; request: string },
  journal: Journal,
) {
  const child = journal.child('Required-check child', 'required-check');
  assert(child instanceof Journal);
  const input = assignment(owner.request, journal);
  const api = requiredChecks(requests);
  await api.assignRequiredCheck(owner, input);
  const result = {
    assignment: input,
    outcome: { kind: 'passed' as const, exit: 0 },
    artifacts: ['evidence/worker-output.log'],
  };
  await api.completeRequiredCheck(owner, result);
  child.finish({ kind: 'satisfied' });
  child.close();
  const pending = assignment(owner.request, journal);
  await api.assignRequiredCheck(owner, pending);
  process.on('message', () => {
    throw new Error('Unexpected worker input');
  });
  process.send?.({ result, pending, run: journal.run, execution: journal.taskID });
}

await run();
