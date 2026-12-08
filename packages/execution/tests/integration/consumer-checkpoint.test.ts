import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { once } from 'node:events';
import { prepareArchitectureProposal } from '../../../architecture/src/index.js';
import { GitHub } from '../../../collaboration/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import type { Milestone } from '../../../direction/src/index.js';
import { Execution, type HostTask } from '../../src/index.js';
import { git } from '../../src/git.js';
import { stackRequest } from '../../src/test-stack-protocol.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const id = 'native-checkpoint';
const activity = 'implementation';
const producer = { id: 'export', owner: 'service' } as Milestone;
const consumer = { id: 'consume', owner: 'client' } as Milestone;
const fixturePath = 'client/checkpoint-fixture.txt';
const failingPath = 'client/intended-red.txt';

test('the Host checks the confirmed fixture before implementation and retains the failing checkout', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { task, workspace } = fixture;
  const execution = new Execution(
    fixture.architecture,
    new Coordination(task.config.storage),
    task.config.storage,
  );
  await approveCheck(fixture);
  fixture.commit('src/service.txt', 'Supplier implementation');
  task.note({ confirmed: git(workspace, 'rev-parse', 'HEAD') });
  execution.completeAssignment(task, producer);
  fixture.commit(fixturePath, 'Approved native fixture');
  const candidate = git(workspace, 'rev-parse', 'HEAD');
  task.note({ confirmed: candidate });
  fixture.commit(failingPath, 'The intended consumer regression');
  const retained = git(workspace, 'rev-parse', 'HEAD');
  t.mock.method(GitHub.prototype, 'remoteHead', async () => retained);
  const calls: Array<{ service: string; args: string[] }> = [];
  const broker = await checkpointBroker(task, calls);
  t.after(() => broker.server.close());
  const signal = new AbortController().signal;
  await checkBeforeActivation(execution, task, signal, broker, calls);
  assertRetainedProof(task, workspace, candidate, retained);
});

function assertRetainedProof(
  task: HostTask,
  workspace: string,
  candidate: string,
  retained: string,
) {
  assert.equal(git(workspace, 'rev-parse', 'HEAD'), retained);
  assert.equal(
    readFileSync(join(workspace, failingPath), 'utf8'),
    'The intended consumer regression',
  );
  const proof = task
    .observations<{ consumerCheckpoint?: { evidence: string } }>()
    .findLast(({ consumerCheckpoint }) => consumerCheckpoint)?.consumerCheckpoint;
  assert.ok(proof);
  const observation = JSON.parse(readFileSync(proof.evidence, 'utf8'));
  assert.equal(observation.candidate.commit, candidate);
  assert.equal(observation.retained.commit, retained);
}

async function checkBeforeActivation(
  execution: Execution,
  task: HostTask,
  signal: AbortSignal,
  broker: Awaited<ReturnType<typeof checkpointBroker>>,
  calls: Array<{ service: string; args: string[] }>,
) {
  assert.equal(await execution.prepareActivity(task, consumer, 'documentation', signal), undefined);
  assert.equal(calls.length, 0);
  const held = await execution.prepareActivity(task, consumer, activity, signal);
  assert.equal(held?.kind, 'blocked');
  assert.match(held.reason, /Checkpoint check did not pass/);
  assert.equal(calls.length, 1);
  broker.pass();
  assert.equal(await execution.prepareActivity(task, consumer, activity, signal), undefined);
  assert.equal(await execution.prepareActivity(task, consumer, activity, signal), undefined);
  assert.deepEqual(calls, [
    { service: 'tests', args: ['service'] },
    { service: 'tests', args: ['service'] },
    { service: 'tests', args: ['client'] },
  ]);
}

async function approveCheck(fixture: AdoptionFixture) {
  const { task, parent } = fixture;
  grantNativeCheck(task);
  const proposal = prepareArchitectureProposal(task.capture, {
    purpose: 'Verify the exact supplier before the consumer changes runtime code',
    implementation: [],
    consequences: [],
    changes: [],
    assignments: [
      {
        ...producer,
        purpose: 'Export interface',
        protectedPaths: [],
        implementationPaths: ['src/service.txt'],
        dependsOn: [],
      },
      consumerAssignment(),
    ],
  });
  await fixture.approve(proposal);
  parent.note({ architectureDelivery: proposal.id });
}

function consumerAssignment() {
  const check = {
    activity,
    operation: id,
    parameters: { service: 'tests' },
    expected: 'Native pass',
  };
  return {
    ...consumer,
    purpose: 'Use the export',
    protectedPaths: [],
    implementationPaths: [fixturePath, failingPath],
    dependsOn: [producer.id],
    consumes: [
      {
        from: producer.id,
        contract: 'Service interface',
        inputs: ['confirmed service'],
        availableBefore: 'consumer runtime',
        check,
        checkpoint: { fixturePaths: [fixturePath], producerCheck: check },
      },
    ],
  };
}

function grantNativeCheck(task: HostTask) {
  const operation = {
    id,
    category: 'build',
    kind: 'command',
    tool: 'check',
    command: '/usr/bin/true',
    args: [{ context: 'owner' }],
    cwd: '.',
    network: false,
    testStack: { action: 'exec', serviceParameter: 'service' },
    parameters: { service: { type: 'string', default: 'tests' } },
  } as const;
  task.capture = {
    ...task.capture,
    operations: { ...task.capture.operations, [id]: { ...operation, args: [...operation.args] } },
    components: {
      ...task.capture.components,
      service: nativeActivity(task.capture.components.service!),
      client: nativeActivity(task.capture.components.client!),
    },
  };
}

function nativeActivity(component: HostTask['capture']['components'][string]) {
  return {
    ...component,
    activityFlow: { sequence: ['documentation', activity, 'review'], requested: [] },
    activities: {
      ...component.activities,
      [activity]: {
        ...component.activities.review!,
        operations: ['checked-edit', id],
        verification: [id],
      },
    },
  };
}

async function checkpointBroker(task: HostTask, calls: Array<{ service: string; args: string[] }>) {
  const socket = join(task.config.storage, 'checkpoint.sock');
  task.config.testStackSocket = socket;
  let status = 1;
  const server = createServer(async (request, reply) => {
    try {
      const input = await readRequest(request);
      assert.equal(input.action, 'exec');
      const source = join(task.config.storage, input.source.directory);
      assert.equal(readFileSync(join(source, fixturePath), 'utf8'), 'Approved native fixture');
      assert.equal(existsSync(join(source, failingPath)), false);
      calls.push({ service: input.service, args: input.args });
      reply.end(
        JSON.stringify({ status, output: 'Native check fixture', source: input.source.digest }),
      );
    } catch (error) {
      reply.statusCode = 500;
      reply.end(String(error));
    }
  });
  server.listen(socket);
  await once(server, 'listening');
  return {
    server,
    pass: () => {
      status = 0;
    },
  };
}

async function readRequest(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return stackRequest.parse(JSON.parse(Buffer.concat(chunks).toString()));
}
