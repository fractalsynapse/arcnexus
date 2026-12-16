import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { commandPrefix } from '../../shell/src/index.js';

interface CommandResult {
  stdout: string;
  stderr: string;
  status: number;
}
export type CommandService = (args: string[]) => Promise<CommandResult>;
type Routes = ReturnType<typeof bindCommands>['routes'];

/** A restricted command never mounts its underlying executable. */
export function bindCommands(
  commands: readonly string[],
  services?: ReadonlyMap<string, CommandService>,
) {
  const binaries: string[] = [],
    clients = new Set<string>();
  const routes = commands.flatMap((command) => {
    const service = services?.get(command);
    const words = commandPrefix(command);
    if (!service) {
      if (words.length !== 1) throw new Error('Missing scoped service for ' + command);
      binaries.push(command);
      return [];
    }
    clients.add(words[0]!);
    return [{ words, service }];
  });
  if (clients.size && !binaries.includes('node'))
    throw new Error('Command clients require authorized node');
  if ([...clients].some((name) => name === 'bash' || binaries.includes(name)))
    throw new Error('Conflicting executable and command client');
  const scripts = Array.from(clients, (name) => ({
    name,
    source: readFileSync(new URL('./command-client.js', import.meta.url), 'utf8'),
  }));
  return { binaries, scripts, routes: routes.sort((a, b) => b.words.length - a.words.length) };
}

/** Validate actual argv from the namespace, independently of the submitted Bash syntax. */
async function dispatch(routes: Routes, raw: string, signal: AbortSignal) {
  try {
    signal.throwIfAborted();
    const argv: unknown = JSON.parse(raw);
    if (
      !Array.isArray(argv) ||
      !argv.every((word) => typeof word === 'string' && !word.includes('\0'))
    )
      throw new Error('Invalid command arguments');
    const route = routes.find(({ words }) => words.every((word, i) => argv[i] === word));
    if (!route) throw new Error('Command not authorized');
    return await route.service(argv.slice(route.words.length));
  } catch (error) {
    return {
      status: 1,
      stdout: '',
      stderr: (error instanceof Error ? error.message : String(error)) + '\n',
    };
  }
}

/** Serialize acknowledged effects, including commands launched together in a pipeline. */
function listen(routes: Routes, signal: AbortSignal) {
  const sockets = new Set<Socket>();
  let pending = Promise.resolve();
  let closing = false;
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    if (closing) return socket.destroy();
    sockets.add(socket);
    let raw = '';
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8').on('data', (bytes) => (raw += bytes));
    socket.once('end', () => {
      if (closing) return;
      pending = pending.then(async () => {
        const result = await dispatch(routes, raw, signal);
        socket.end(JSON.stringify(result));
      });
    });
  });
  async function close() {
    closing = true;
    server.close();
    for (const socket of sockets) socket.destroy();
    await pending;
  }
  return { server, close };
}

/** Bind a fresh private socket only for the lifetime of this confined process. */
export async function withCommands<T>(
  routes: Routes,
  signal: AbortSignal,
  run: (mount: string[]) => Promise<T>,
) {
  if (!routes.length) return run([]);
  const directory = mkdtempSync(join(tmpdir(), 'arc-service-'));
  const path = join(directory, 'commands');
  const { server, close } = listen(routes, signal);
  try {
    await once(server.listen(path), 'listening');
    return await run(['--ro-bind', path, '/run/arc/commands']);
  } finally {
    try {
      await close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
