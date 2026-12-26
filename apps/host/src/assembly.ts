import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { lstatSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  databaseMount,
  verifyCheckSandbox,
  environment,
  siblingInvocation,
  snapshotDigest,
} from '../../../packages/execution/src/index.js';

if (snapshotDigest('/workspace') !== process.argv[2])
  throw new Error('Verification snapshot changed');
const database = process.env.ARC_PRIVATE_CHECK === 'postgresql';
if (database !== Boolean(lstatSync('/postgres.sock', { throwIfNoEntry: false })?.isSocket()))
  throw new Error('Verification database mount mismatch');
const endpoint = '/control/verification.sock';
verifyCheckSandbox('/tmp');
const broker = createServer((client) => {
  // The outer mount retains its connection while subsequent siblings see no socket path.
  rmSync(endpoint, { force: true });
  client.on('error', () => client.destroy());
  void supervise(client).catch((error: unknown) => {
    console.error(error);
    client.destroy();
  });
});
broker.listen(endpoint);
await once(broker, 'listening');
const root = spawn(
  '/usr/bin/bwrap',
  [
    ...environment,
    ...(database ? databaseMount('/postgres.sock') : []),
    '--bind',
    '/tmp',
    '/tmp',
    '--bind',
    '/workspace',
    '/workspace',
    '--ro-bind',
    '/dependencies',
    '/workspace/node_modules',
    '--ro-bind',
    endpoint,
    '/run/verification.sock',
    '--ro-bind',
    fileURLToPath(new URL('./assembly-client.js', import.meta.url)),
    '/usr/bin/bwrap',
    '--chdir',
    '/workspace',
    '--',
    '/bin/sh',
    '-ec',
    'test -x /usr/bin/unshare; if unshare --user true 2>/dev/null; then exit 1; fi; exec "$@"',
    'verification',
    ...process.argv.slice(3),
  ],
  { stdio: 'inherit' },
);
const [status] = await once(root, 'exit');
broker.close();
process.exitCode = status ?? 1;

/** Pass only reconstructed commands and their declared streams to a fresh sibling. */
async function supervise(client: Socket) {
  const lines = createInterface({ input: client })[Symbol.asyncIterator]();
  const first = await lines.next();
  if (first.done) return;
  const { args, descriptors } = siblingInvocation(JSON.parse(first.value));
  const child = spawn('/usr/bin/bwrap', args, {
    env: {},
    cwd: '/',
    stdio: ['pipe', 'pipe', 'pipe', ...descriptors.map(() => 'pipe' as const)],
  });
  client.once('close', () => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });
  const done = once(child, 'close');
  client.write(JSON.stringify({ descriptors }) + '\n');
  child.stdio.forEach((pipe, fd) => {
    pipe?.on('error', () => {
      if (descriptors[fd - 3] !== 'both') client.destroy();
    });
    if (fd !== 0 && descriptors[fd - 3] !== 'in')
      pipe?.on('data', (data: Buffer) =>
        client.write(JSON.stringify({ fd, data: data.toString('base64') }) + '\n'),
      );
  });
  void done.then(
    ([status]) => client.end(JSON.stringify({ status }) + '\n'),
    () => client.destroy(),
  );
  await receive(lines, child, descriptors);
}

async function receive(lines: AsyncIterable<string>, child: ChildProcess, descriptors: string[]) {
  for await (const line of lines) {
    const { fd, data } = JSON.parse(line);
    const pipe = child.stdio[fd];
    if (
      !Number.isInteger(fd) ||
      !pipe ||
      !('write' in pipe) ||
      (fd !== 0 && !['in', 'both'].includes(descriptors[fd - 3] ?? ''))
    )
      throw new Error('Invalid verification stream');
    if (data === undefined) pipe.end();
    else pipe.write(Buffer.from(data, 'base64'));
  }
}
