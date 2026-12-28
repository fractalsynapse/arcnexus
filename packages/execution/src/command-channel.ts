import type { Duplex } from 'node:stream';
import { commandPrefix } from '../../shell/src/index.js';

interface CommandResult {
  confirmedRegression?: string;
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
  if ([...clients].some((name) => name === 'bash' || binaries.includes(name)))
    throw new Error('Conflicting executable and command client');
  return {
    binaries,
    clients: [...clients],
    routes: routes.sort((a, b) => b.words.length - a.words.length),
  };
}

/** Validate actual argv from the namespace, independently of the submitted Bash syntax. */
async function dispatch(routes: Routes, raw: string, signal: AbortSignal, confirmed: Set<string>) {
  try {
    signal.throwIfAborted();
    const fields = raw.split('\0');
    if (!fields.every((field) => field.startsWith('+')))
      throw new Error('Invalid command arguments');
    const argv = fields.map((field) => field.slice(1));
    const route = routes.find(({ words }) => words.every((word, i) => argv[i] === word));
    if (!route) throw new Error('Command not authorized');
    if (confirmed.has(JSON.stringify(argv)))
      throw new Error(
        'The Host already executed and confirmed this regression. A plain invocation requests a pass. Use the returned evidence or start a separate Bash call for a new check.',
      );
    const result = await route.service(argv.slice(route.words.length));
    if (result.confirmedRegression)
      confirmed.add(JSON.stringify(result.confirmedRegression.split(/\s+/)));
    return result;
  } catch (error) {
    return {
      status: 1,
      stdout: '',
      stderr: (error instanceof Error ? error.message : String(error)) + '\n',
    };
  }
}

// Bash variables cannot contain NUL. Escape only the two special cases consumed by printf %b.
function encode(text: string) {
  return text.replaceAll('\\', '\\\\').replaceAll('\0', '\\0000');
}

async function* frames(wire: Duplex) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let pending = '';
  for await (const chunk of wire) {
    pending += decoder.decode(chunk as Buffer, { stream: true });
    let end: number;
    while ((end = pending.indexOf('\0\0')) !== -1) {
      yield pending.slice(0, end);
      pending = pending.slice(end + 2);
    }
  }
  if (decoder.decode() || pending) throw new Error('Incomplete command request');
}

/** Every stream belongs to one invocation. Only an acknowledged reply releases another reader. */
export function commandChannel(routes: Routes, signal: AbortSignal) {
  if (!routes.length) return;
  return async (wire: Duplex, turn: Duplex) => {
    // A process that never invokes a service closes with its initial turn unread.
    turn.on('error', () => {});
    turn.write('.');
    // A later Bash invocation must still be able to request an independent passing check.
    const confirmed = new Set<string>();
    let awaitingAck = false;
    for await (const frame of frames(wire)) {
      if (awaitingAck !== !frame) throw new Error('Invalid command sequence');
      awaitingAck = !awaitingAck;
      if (!frame) {
        turn.write('.');
        continue;
      }
      const { status, stdout, stderr } = await dispatch(routes, frame, signal, confirmed);
      if (signal.aborted) return;
      if (!wire.destroyed) wire.write([status, encode(stdout), encode(stderr), ''].join('\0'));
    }
    if (awaitingAck && !signal.aborted) throw new Error('Missing command acknowledgement');
  };
}

/** Revalidate the activation before every trusted request, including calls inside scripts. */
export function authorizedServices(
  input: ReadonlyMap<string, CommandService>,
  validate: () => Promise<void>,
) {
  const services = new Map<string, CommandService>();
  for (const [name, service] of input) {
    services.set(name, async (args) => {
      await validate();
      return service(args);
    });
  }
  return services;
}
