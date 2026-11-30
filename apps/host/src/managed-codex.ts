import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { z } from 'zod';
import {
  AppServerConnection,
  managedCodexWorker as endpoint,
  type managedExecutor,
} from '../../../packages/execution/src/app-server.js';

type Executor = z.output<typeof managedExecutor>;

/** Start this receipt's credential-free executor and require the launcher's private broker. */
export async function openManagedCodex(binding: Executor, workspace: string) {
  const child = spawn('/usr/local/bin/codex', executorArguments(binding.digest), {
    cwd: workspace,
    env: { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stopped = once(child, 'close');
  void stopped.catch(() => {});
  child.stderr.pipe(process.stderr, { end: false });
  try {
    await waitForExecutor(child);
    return await connectWorker(child, stopped);
  } catch (error) {
    child.kill();
    await stopped.catch(() => {});
    throw error;
  }
}

function executorArguments(digest: string) {
  return [
    'exec-server',
    '--listen',
    'ws://0.0.0.0:' + endpoint.executorPort,
    '--ws-auth',
    'capability-token',
    '--ws-token-sha256',
    digest,
  ];
}

/** Connect only after the executor emits its actual listening endpoint. */
async function waitForExecutor(child: ChildProcessWithoutNullStreams) {
  const lines = createInterface({ input: child.stdout });
  try {
    for await (const line of lines) if (line === 'ws://0.0.0.0:' + endpoint.executorPort) return;
    throw new Error('Managed Codex executor stopped before startup');
  } finally {
    lines.close();
  }
}

/** End the receipt's Host activation if either of its two private transports exits. */
async function connectWorker(child: ChildProcessWithoutNullStreams, stopped: Promise<unknown>) {
  const socket = createConnection(join(endpoint.control, endpoint.listener));
  const connection = new AppServerConnection(socket, socket);
  void stopped.then(
    () => socket.destroy(),
    () => socket.destroy(),
  );
  try {
    await connection.request('worker/ready', {});
  } catch (error) {
    socket.destroy();
    throw error;
  }
  return {
    connection,
    close: async () => {
      socket.destroy();
      child.kill();
      await stopped;
    },
  };
}
