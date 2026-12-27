import { VerificationReceipt } from '../../src/verification-receipt.js';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AssemblyWorker } from '../../src/assembly-worker.js';
import {
  stackRequest,
  type Supervision,
} from '../../../../packages/execution/src/test-stack-protocol.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

const key = 'a'.repeat(64);
const image = 'sha256:' + key;
const source = { directory: 'stack-source-Fixture', digest: 'b'.repeat(64) };
const request = { action: 'verify' as const, command: 'npm test', dependencies: key, source };

test('Assembly requests cannot choose a mount, image or replacement command', async () => {
  for (const invalid of [
    { image },
    { dependencies: '../outside' },
    { source: { ...source, directory: '../outside' } },
  ])
    assert.equal(stackRequest.safeParse({ ...request, ...invalid }).success, false);
  const worker = new AssemblyWorker('/absent', 'unit', image, request.command, async () =>
    assert.fail('unexpected Docker call'),
  );
  await assert.rejects(
    worker.run({ ...request, command: 'npm test -- changed' }, new AbortController().signal),
    /approved command/,
  );
});

test('Assembly uses an offline read-only guest and reaps the lease after interrupted attachment', async (t) => {
  const storage = setup(t);
  let live = false;
  let invocation: string[] = [];
  const signal = new AbortController();
  const worker = new AssemblyWorker(
    storage,
    'unit',
    image,
    request.command,
    async (args, active) => {
      active.throwIfAborted();
      if (args[0] === 'create') {
        invocation = args;
        live = true;
      } else if (args[0] === 'start') {
        signal.abort();
        active.throwIfAborted();
      } else if (args[0] === 'rm') live = false;
      else if (args[0] === 'inspect') return { status: 0, output: '{}' };
      else assert.equal(args[0], 'ps');
      return { status: 0, output: live ? key : '' };
    },
  );
  await assert.rejects(worker.run(request, signal.signal), { name: 'AbortError' });
  assert.equal(live, false);
  assertGuest(invocation);
});

function assertGuest(args: string[]) {
  assert.ok(
    args.includes('--network=none') &&
      args.includes('--read-only') &&
      args.includes('--cap-drop=ALL'),
  );
  assert.ok(
    args
      .filter((value) => value.startsWith('type=bind'))
      .every((value) => value.endsWith(',readonly')),
  );
  const supervisor = args.at(-5)!.split('\n').at(-1)!;
  const script = supervisor.replace('/app/dist/apps/host/src/assembly-output.js', '-e');
  const guest = spawnSync(
    '/bin/sh',
    [
      '-ec',
      script,
      'assembly',
      'console.error("supervisor"); console.log("TAP version 13"); console.error("diagnostic");console.log("1..0")',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(guest.status, 0);
  assert.equal(guest.stdout + guest.stderr, 'supervisor\nTAP version 13\ndiagnostic\n1..0\n');
  assert.deepEqual(args.slice(-3), [source.digest, 'npm', 'test']);
}

test('A supervised verification request binds its exact scope and cannot choose a socket', () => {
  const scope = { owner: 'component', activity: 'implementation', mode: 'required' };
  const supervised = { ...request, supervision: scope };
  assert.deepEqual(stackRequest.parse(supervised), supervised);
  for (const invalid of [
    { socket: '/tmp/other' },
    { supervision: { ...scope, mode: 'interactive' } },
    { supervision: { ...scope, socket: '/tmp/other' } },
  ])
    assert.equal(stackRequest.safeParse({ ...supervised, ...invalid }).success, false);
});

function refusalWorker(supervision: Supervision) {
  return new AssemblyWorker(
    '/absent',
    'unit',
    image,
    request.command,
    async () => assert.fail('unexpected Docker call'),
    [{ ...supervision, command: request.command }],
  );
}

test('A scoped check cannot borrow the assembled command or a different activity', async () => {
  const supervision = { owner: 'component', activity: 'implementation', mode: 'required' } as const;
  const worker = refusalWorker(supervision);
  const signal = new AbortController().signal;
  for (const change of [
    { owner: 'other' },
    { activity: 'other' },
    { mode: 'regression' as const },
    { fixture: 'postgresql' as const },
  ])
    await assert.rejects(
      worker.run({ ...request, supervision: { ...supervision, ...change } }, signal),
      /approved command/,
    );
});

function privateWorker() {
  const supervision = {
    owner: 'component',
    activity: 'testing',
    mode: 'regression',
    fixture: 'postgresql',
  } as const;
  const worker = refusalWorker(supervision);
  const assignment = {
    id: 'check',
    receipt: 'receipt',
    execution: 'execution',
    run: 1,
    candidate: source.digest,
    authority: 'capture',
    owner: supervision.owner,
    activity: supervision.activity,
    check: { command: request.command, input: key },
    provider: 'private',
    runtime: image,
    fixture: 'fixture',
    attempt: 'attempt',
  };
  return { supervision, worker, assignment };
}

test('Private supervision rejects missing, stale and mismatched assignments before mounting', async () => {
  const { supervision, worker, assignment } = privateWorker();
  const scoped = { ...request, supervision };
  const signal = new AbortController().signal;
  const provider = { socketFor: () => assert.fail('unexpected socket resolution') };
  await assert.rejects(worker.run(scoped, signal, provider), /approved command/);
  await assert.rejects(worker.run({ ...scoped, assignment }, signal), /verification scope/);
  for (const change of [
    { candidate: key },
    { owner: 'other' },
    { activity: 'other' },
    { check: { command: 'npm test -- extra', input: key } },
  ])
    await assert.rejects(
      worker.run({ ...scoped, assignment: { ...assignment, ...change } }, signal, provider),
      /verification scope/,
    );
});

function setup(t: import('node:test').TestContext) {
  const storage = mkdtempSync(join(tmpdir(), 'receipt-'));
  t.after(() => rmSync(storage, { recursive: true, force: true }));
  mkdirSync(join(storage, source.directory));
  mkdirSync(join(storage, 'dependencies', key, 'node_modules'), { recursive: true });
  return storage;
}

function recordingDocker() {
  let starts = 0;
  let token = '';
  const docker = async (args: string[]) => {
    if (args[0] === 'create') {
      token = args.find((v) => v.startsWith('ARC_COMPLETION='))!.split('=')[1]!;
      return { status: 0, output: key };
    }
    if (args[0] === 'start') starts++;
    if (args[0] === 'inspect')
      return {
        status: 0,
        output: JSON.stringify({ Status: 'exited', ExitCode: 0, OOMKilled: false, Error: '' }),
      };
    return {
      status: 0,
      output:
        args[0] === 'start'
          ? 'verified\n' +
            token +
            ' 0 ' +
            createHash('sha256').update('verified').digest('hex') +
            '\n'
          : '',
    };
  };
  return { docker, starts: () => starts };
}

test('A replacement recovers a confirmed guest once per identical verification attempt', async (t) => {
  const storage = setup(t);
  const { docker, starts } = recordingDocker();
  const run = (attempt: string) =>
    new AssemblyWorker(storage, 'unit', image, request.command, docker).run(
      { ...request, attempt },
      t.signal,
    );
  const id = '17d4a0e8-127b-4b36-a28b-5f2f12781c46';
  assert.equal((await run(id)).status, 0);
  assert.deepEqual(await run(id), { status: 0, output: 'verified' });
  assert.equal(starts(), 1);
  await run('5c831099-f86f-4bdc-99b2-729cbfd23930');
  assert.equal(starts(), 2);
});

test('A detached exit requires the exact intact transcript and captured dependency identity', async (t) => {
  const storage = setup(t);
  let output = 'partial';
  const docker = async ([action]: string[]) => ({
    status: 0,
    output:
      action === 'logs'
        ? output
        : JSON.stringify({ Status: 'exited', ExitCode: 0, OOMKilled: false, Error: '' }),
  });
  const receipt = new VerificationReceipt(storage, 'one', docker);
  const input = { ...request, attempt: crypto.randomUUID() };
  const identity = receipt.key(input, image);
  const token = crypto.randomUUID();
  receipt.start({ key: identity, id: key, token });
  await receipt.reconcile(t.signal, identity);
  assert.equal(receipt.read(identity), undefined);
  const digest = createHash('sha256').update('complete').digest('hex');
  output = 'incomplete\n' + token + ' 0 ' + digest + '\n';
  await receipt.reconcile(t.signal, identity);
  assert.equal(receipt.read(identity), undefined);
  output = 'complete\n' + token + ' 0 ' + digest + '\n';
  await receipt.reconcile(t.signal, identity);
  assert.deepEqual(receipt.read(identity), { status: 0, output: 'complete' });
  assert.equal(
    receipt.read(receipt.key({ ...input, dependencies: 'c'.repeat(64) }, image)),
    undefined,
  );
  assert.equal(new VerificationReceipt(storage, 'two', docker).read(identity), undefined);
});
