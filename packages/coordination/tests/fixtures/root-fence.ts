import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { Journal, WorkflowRequests, hostedProjectCoordination } from '../../src/index.js';
import { workflowRequest } from '../../../commands/src/index.js';
import { fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';

/** Claim a command after cutting over an actual retained SQLite journal. */
export async function claimed(t: TestContext, input: unknown) {
  const state = await fixture(t);
  const seed = state.sqlite.admit(state.project, 'Retained root-fence history');
  assert(seed instanceof Journal);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  await state.setup.cutover(state.directory, state.project);
  const requests = new WorkflowRequests(state.database);
  const caller = { remote: state.project, principal: 'operator' };
  const id = randomUUID();
  await requests.submit(caller, id, workflowRequest.parse(input), 'captured');
  const owner = { remote: state.project, worker: randomUUID(), request: id, revision: 'captured' };
  assert.equal((await requests.claim(owner))?.id, id);
  const coordination = hostedProjectCoordination({
    project: state.project,
    worker: owner.worker,
    request: id,
    connectionString: url!,
    exclusivePublication: true,
  });
  return { ...state, requests, caller, id, owner, coordination };
}

/** Hash exactly the compact parsed producer bytes, including string whitespace. */
export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

/** Close an unexpected writer while preserving the refusal assertion on the old base. */
export function assertRefused(
  admit: () => ReturnType<ReturnType<typeof hostedProjectCoordination>['admit']>,
) {
  let admitted: ReturnType<ReturnType<typeof hostedProjectCoordination>['admit']>;
  try {
    assert.throws(() => {
      admitted = admit();
    });
  } finally {
    if (admitted instanceof Journal) admitted.close();
  }
}
