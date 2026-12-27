import { textDigest } from '../../../foundation/src/index.js';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { once } from 'node:events';
import { prepareArchitectureProposal } from '../../../architecture/src/index.js';
import { GitHub } from '../../../collaboration/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import type { Milestone } from '../../../direction/src/index.js';
import { Execution, snapshotDigest, type HostTask } from '../../src/index.js';
import { git } from '../../src/git.js';
import { stackRequest } from '../../src/test-stack-protocol.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const activity = 'implementation';
const producer = { id: 'export', owner: 'service' } as Milestone;
const consumer = { id: 'consume', owner: 'client' } as Milestone;
const fixturePath = 'client/checkpoint-fixture.txt';
const failingPath = 'client/intended-red.txt';

/** Use the real execution boundary and the fixture's retained journal. */
function checkpointExecution({ task, architecture }: AdoptionFixture) {
  const { storage } = task.config;
  return new Execution(architecture, new Coordination(storage), storage);
}

test('the Host checks the confirmed fixture before implementation and retains the failing checkout', async (t) => {
  const fixture = new AdoptionFixture(t, 'checkpoint');
  const { task, workspace } = fixture;
  const execution = checkpointExecution(fixture);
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
  const proof = latestProof(task);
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
    { service: 'tests', args: ['test', '--', 'service'] },
    { service: 'tests', args: ['test', '--', 'service'] },
    { service: 'tests', args: ['test', '--', 'client'] },
  ]);
}

async function approveCheck(fixture: AdoptionFixture) {
  const { task, parent } = fixture;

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
  const check = (owner: string) => ({
    activity,
    command: 'npm test -- ' + owner,
    service: 'tests',
    expected: 'Native pass',
  });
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
        check: check(consumer.owner),
        checkpoint: { fixturePaths: [fixturePath], producerCheck: check(producer.owner) },
      },
    ],
  };
}

const images = { tests: 'fixture-tests' };

async function checkpointBroker(task: HostTask, calls: Array<{ service: string; args: string[] }>) {
  task.config.testStackSocket = join(task.config.storage, 'checkpoint.sock');
  let status = 1;
  let source: string | undefined;
  let instance = 'initial';
  const server = createServer(async (request, reply) => {
    try {
      const input = await readRequest(request, task);
      if (input.action === 'status') {
        const output = JSON.stringify({ ID: instance, Service: 'tests', State: 'running' });
        reply.end(JSON.stringify({ status: 0, output, images, source }));
        return;
      }
      source = input.source.digest;
      calls.push({ service: input.service, args: input.args });
      const output = 'Native check fixture';
      reply.end(JSON.stringify({ status, serviceCwd: '/workspace', images, output, source }));
    } catch (error) {
      reply.statusCode = 500;
      reply.end(String(error));
    }
  });
  server.listen(task.config.testStackSocket);
  await once(server, 'listening');
  return {
    server,
    pass: () => (status = 0),
    replace: () => (instance = 'replacement'),
  };
}

async function readRequest(request: IncomingMessage, task: HostTask) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const input = stackRequest.parse(JSON.parse(Buffer.concat(chunks).toString()));
  if (input.action === 'status') return { action: input.action } as const;
  assert.equal(input.action, 'exec');
  const source = join(task.config.storage, input.source.directory);
  assert.equal(readFileSync(join(source, fixturePath), 'utf8'), 'Approved native fixture');
  assert.equal(existsSync(join(source, failingPath)), false);
  assert.equal(input.executable, 'npm');
  return input;
}

test('a lost Compose reply preserves partial evidence without confirming an exit', async (t) => {
  const fixture = new AdoptionFixture(t, 'checkpoint');
  const { task } = fixture;
  fixture.commit(fixturePath, 'Approved native fixture');
  task.config.testStackSocket = join(task.config.storage, 'lost.sock');
  const server = createServer(async (request, reply) => {
    const input = await readRequest(request, task);
    assert.equal(input.action, 'exec');
    const identity = {
      source: input.source.digest,
      images,
      serviceCwd: '/workspace',
    };
    reply.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    reply.write(JSON.stringify(identity) + '\n"partial');
    reply.end(' output\\n"\n');
  });
  server.listen(task.config.testStackSocket);
  t.after(() => server.close());
  await once(server, 'listening');
  const check = await task.check('npm test -- service', new AbortController().signal, {
    owner: 'service',
    activity,
  });
  assert.equal(check.status, null);
  assert.match(readFileSync(check.log, 'utf8'), /partial output/);
  assert.equal(check.images?.tests, 'fixture-tests');
  assert.equal(check.serviceCwd, '/workspace');
});

test('a linked supplier verifies a paused requester through its Host sequence gate without completing its assignment', async (t) => {
  const fixture = new AdoptionFixture(t, 'sequence');
  const { task, workspace } = fixture;
  const execution = checkpointExecution(fixture);
  fixture.commit(fixturePath, 'Approved native fixture');
  const head = git(workspace, 'rev-parse', 'HEAD');
  const regression = producerRed(task, workspace);
  const supplier = linkProducer(task, head);
  let remote = head;
  t.mock.method(GitHub.prototype, 'remoteHead', async () => remote);
  const calls: Array<{ service: string; args: string[] }> = [];
  const broker = await checkpointBroker(task, calls);
  t.after(() => broker.server.close());
  const signal = new AbortController().signal;
  const run = () => execution.prepareActivity(task, supplier, activity, signal);
  assert.equal((await run())?.kind, 'blocked');
  broker.pass();
  calls.length = 0;
  assert.equal(await run(), undefined);
  assert.deepEqual(latestProof(task).producerRed?.regression, regression);
  fixture.commit(failingPath, 'Supplier-only regression');
  assert.match((await run())?.reason ?? '', /retained work branch/);
  remote = git(workspace, 'rev-parse', 'HEAD');
  assert.equal(await run(), undefined);
  assert.equal(calls.length, 1);
  await checkInvalidation(task, run, calls, broker);
});

/** A different runtime, replacement service or damaged proof must invalidate reuse. */
async function checkInvalidation(
  task: HostTask,
  run: () => ReturnType<Execution['prepareActivity']>,
  calls: unknown[],
  broker: Awaited<ReturnType<typeof checkpointBroker>>,
) {
  task.config.runtime = { image: 'replacement', base: 'replacement' };
  assert.equal(await run(), undefined);
  assert.equal(calls.length, 2);
  broker.replace();
  assert.equal(await run(), undefined);
  assert.equal(calls.length, 3);
  const proof = latestProof(task);
  writeFileSync(proof.evidence, 'damaged');
  assert.match((await run())?.reason ?? '', /Changed retained artifact/);
}

function linkProducer(task: HostTask, head: string, confirmed = true, requester = producer.id) {
  const supplier = {
    ...consumer,
    checkpointFrom: producer.id,
    steps: [
      { activity, checklist: [] },
      { activity: 'review', checklist: [] },
    ],
  };
  const request = {
    kind: 'supplier',
    owner: consumer.owner,
    requester: producer.id,
    milestone: consumer.id,
  };
  task.note({ checkpoint: { head } });
  if (confirmed) task.note({ confirmed: head });
  task.note({ activation: { milestone: requester, owner: producer.owner, outcome: request } });
  task.note({ feedback: request });
  task.note({
    plan: { milestones: [supplier, producer] },
    supplier: { milestone: consumer.id, request },
  });
  return supplier;
}

test('the Host refuses unconfirmed and unrelated producer links before a supplier check', async (t) => {
  const fixture = new AdoptionFixture(t, 'checkpoint');
  const { task, workspace } = fixture;
  const execution = checkpointExecution(fixture);
  const head = git(workspace, 'rev-parse', 'HEAD');
  const linked = linkProducer(task, head, false);
  const run = (milestone: Milestone) =>
    execution.prepareActivity(task, milestone, activity, new AbortController().signal);
  assert.match((await run(linked))?.reason ?? '', /no confirmed producer/);
  assert.match((await run({ ...linked, checkpointFrom: 'other' }))?.reason ?? '', /Missing linked/);
});

test('a confirmed commit cannot stand in for the requesting activation', async (t) => {
  const fixture = new AdoptionFixture(t, 'checkpoint');
  const { task, workspace } = fixture;
  const execution = checkpointExecution(fixture);
  const linked = linkProducer(task, git(workspace, 'rev-parse', 'HEAD'), true, 'another');
  assert.match(
    (await execution.prepareActivity(task, linked, activity, new AbortController().signal))
      ?.reason ?? '',
    /requesting activation/,
  );
});

/** Locate the latest immutable checkpoint proof in this run. */
function latestProof(task: HostTask) {
  const proof = task
    .observations<{
      consumerCheckpoint?: { evidence: string; producerRed?: { regression: unknown } };
    }>()
    .findLast(({ consumerCheckpoint }) => consumerCheckpoint)?.consumerCheckpoint;
  assert.ok(proof);
  return proof;
}

function producerRed(task: HostTask, workspace: string) {
  const regression = {
    status: 1,
    intent: 'Preserve unfinished work',
    assertion: 'Public workflow refused the new request',
  };
  const log = task.store('producer.log', 'verified regression');
  const inputs = { source: snapshotDigest(workspace), authority: task.capture.source.revision };
  const command = 'npm test';
  const scope = { owner: producer.owner, activity: 'testing', expected: 'fail', regression };
  task.note({
    command: {
      command,
      log,
      inputs,
      status: 1,
      expected: regression,
      digest: textDigest('verified regression'),
    },
  });
  task.note({
    checkOrigin: 'tool',
    scope,
    check: { id: command, inputs, status: 1, regression, log },
  });
  return regression;
}
