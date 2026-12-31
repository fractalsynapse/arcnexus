import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { workflowReceipt } from '../../../../packages/commands/src/index.js';
import {
  hostedProjectCoordination,
  type Journal,
  WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import {
  commandClient,
  connectionString,
  fixture,
  gateway,
  type Api,
} from '../fixtures/hosted-workflow.js';

export const suite = { owner: 'host-app', level: 'integration', tags: ['postgresql'] } as const;

const approved = { revision: 'b'.repeat(40), runtime: image('d') };
const principal = 'isolated-operator';
const goal = 'Continue a checked issue from its retained staging hold';
const diagnostic =
  'Observe the staging check policy: Error: No native staging checks or required external CI are declared';

function image(value: string) {
  const digest = 'sha256:' + value.repeat(64);
  return { image: digest, base: digest };
}

async function retainHold(
  requests: WorkflowRequests,
  remote: string,
  revision: string,
  dispatched: boolean,
) {
  const request = randomUUID();
  const caller = { remote, principal };
  const owner = { remote, revision, request, worker: 'prior-host', runtime: image('a') };
  await requests.submit(caller, request, { command: 'task_run', goal }, revision);
  assert.ok(await requests.claim(owner));
  const run = hostedProjectCoordination({
    project: remote,
    request,
    worker: owner.worker,
    connectionString: connectionString!,
  }).admit(remote, goal, true, 'hosted:' + request);
  assert(run && 'record' in run);
  await settleLegacyHold(requests, owner, run, dispatched);
  return { caller, owner, source: await requests.read(caller, request) };
}

/** Finish the earlier attempt in its own journal and preserve its original receipt. */
async function settleLegacyHold(
  requests: WorkflowRequests,
  owner: { remote: string; revision: string; request: string; worker: string },
  run: Journal,
  dispatched: boolean,
) {
  const { revision, request } = owner;
  const outcome = {
    kind: 'blocked',
    resume: 'staging',
    reason: diagnostic,
    evidence: ['original.log'],
  } as const;
  try {
    recordPolicyHold(run, revision, dispatched);
    run.finish(outcome);
    await requests.bind(owner, request, run.taskID);
  } finally {
    run.close();
  }
  await requests.settle(owner, request, outcome);
}

/** Journal the trusted delivery evidence paired with the exact retained checkpoint. */
function recordPolicyHold(run: Journal, revision: string, dispatched: boolean) {
  const head = 'e'.repeat(40);
  const candidate = 'f'.repeat(40);
  run.record({ baseRevision: revision, issue: '17' });
  run.record({
    checkpoint: { head },
    confirmed: head,
    position: { completed: 1, activities: {} },
  });
  run.record({
    publication: {
      head,
      candidate,
      parent: revision,
      branch: '17-task',
      issue: '17',
      target: 'staging',
    },
  });
  run.record({
    publicationHold: { head, candidate, branch: '17-task', requiredAction: diagnostic },
  });
  if (dispatched)
    run.record({
      gitPublication: { reviewedSource: head, expectedTarget: revision, tree: candidate },
    });
}

test(
  'Retry selects verified current staging and the approved image on the original receipt',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const { caller, owner, source } = await retainHold(requests, remote, revision, false);
    const { api } = await gateway(
      t,
      requests,
      remote,
      revision,
      async () => approved.revision,
      approved,
    );
    await verifyDuplicateRetry(api, source);
    await verifyRetainedAssignment(requests, remote, source);
    assert.equal(await requests.claim(owner), undefined);
    await verifyClaim(new WorkflowRequests(database), caller, owner, source);
  },
);

async function verifyRetainedAssignment(
  requests: WorkflowRequests,
  remote: string,
  source: Awaited<ReturnType<typeof retainHold>>['source'],
) {
  const [assignment] = await requests.loadAssignments(remote);
  assert.deepEqual(
    assignment && {
      id: assignment.id,
      revision: assignment.revision,
      state: assignment.state,
      parallel: assignment.parallel,
      stagingRecovery: (assignment as { stagingRecovery?: boolean }).stagingRecovery,
    },
    {
      id: source.id,
      revision: approved.revision,
      state: 'queued',
      parallel: true,
      stagingRecovery: true,
    },
  );
}

/** Use the public Retry route and acknowledge duplicate submission of the same generation. */
async function verifyDuplicateRetry(
  api: Api,
  source: Awaited<ReturnType<typeof retainHold>>['source'],
) {
  const call = commandClient(api);
  const path = '/' + source.id;
  const response = await call(path + '/retry', 'POST', { version: source.version });
  assert.equal(response.status, 202, await response.clone().text());
  const queued = workflowReceipt.parse(await response.json());
  assert.deepEqual([queued.id, queued.execution], [source.id, source.execution]);
  const duplicate = await call(path + '/retry', 'POST', { version: source.version });
  assert.equal(workflowReceipt.parse(await duplicate.json()).version, queued.version);
}

/** Match the guarded runtime and preserve the receipt's original provenance after restart. */
async function verifyClaim(
  restarted: WorkflowRequests,
  caller: Awaited<ReturnType<typeof retainHold>>['caller'],
  owner: Awaited<ReturnType<typeof retainHold>>['owner'],
  source: Awaited<ReturnType<typeof retainHold>>['source'],
) {
  await assert.rejects(
    restarted.claim({ ...owner, revision: approved.revision }),
    /pinned Host image/,
  );
  const claimed = await restarted.claim({ ...owner, ...approved, worker: 'recovery-host' });
  assert.equal(claimed?.id, source.id);
  assert.equal(claimed?.execution, source.execution);
  assert.equal((await restarted.read(caller, source.id)).revision, owner.revision);
  assert.deepEqual((await restarted.read(caller, source.id)).runtime, owner.runtime);
}

for (const dispatched of [true, false])
  test(
    dispatched
      ? 'a retained dispatch continues on the original binding'
      : 'same-base policy restoration retains the original binding',
    { skip: !connectionString },
    async (t) => {
      const { database, remote, revision } = await fixture(t);
      const requests = new WorkflowRequests(database);
      const { owner, source } = await retainHold(requests, remote, revision, dispatched);
      const { api } = await gateway(
        t,
        requests,
        remote,
        revision,
        async () => (dispatched ? approved.revision : revision),
        dispatched ? approved : undefined,
      );
      const response = await commandClient(api)('/' + source.id + '/retry', 'POST');
      assert.equal(response.status, 202);
      assert.equal((await requests.loadAssignments(remote))[0]?.revision, revision);
      assert.equal((await requests.claim(owner))?.id, source.id);
    },
  );

test(
  'a hosted pre-dispatch retry reuses the checked work, reviews the rebased tree and verifies the real landing',
  { skip: !connectionString || process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { nativeRecovery } = await import('../fixtures/staging-recovery-native.js');
    await nativeRecovery(t);
  },
);

for (const variant of ['missing', 'moved'] as const)
  test(
    'Retry holds when the trusted staging recovery deployment is ' + variant,
    { skip: !connectionString },
    async (t) => {
      const { database, remote, revision } = await fixture(t);
      const requests = new WorkflowRequests(database);
      const { caller, source } = await retainHold(requests, remote, revision, false);
      const { api } = await gateway(
        t,
        requests,
        remote,
        revision,
        async () => 'c'.repeat(40),
        variant === 'missing' ? undefined : approved,
      );
      const response = await commandClient(api)('/' + source.id + '/retry', 'POST', {
        version: source.version,
      });
      assert.equal(response.status, 422);
      assert.deepEqual(await requests.read(caller, source.id), source);
    },
  );

for (const variant of ['protected', 'moved', 'binding', 'prepared', 'profile'] as const)
  test(
    'a hosted Retry preserves the old work when staging is ' + variant,
    { skip: !connectionString || process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
    async (t) => {
      const { nativeRecovery } = await import('../fixtures/staging-recovery-native.js');
      await nativeRecovery(t, variant);
    },
  );
