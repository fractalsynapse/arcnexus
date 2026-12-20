import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { Duplex, type Readable } from 'node:stream';

export interface ProcessObservation {
  channel: 'stdout' | 'stderr';
  text: string;
}

interface ProcessOptions {
  cwd: string;
  signal: AbortSignal;
  log?: string;
  stderrLog?: string;
  input?: string | Buffer;
  env?: NodeJS.ProcessEnv;
  output?(event: ProcessObservation): void;
  captureOutput?: boolean;
  retainInterruption?: boolean;
  captureStatusPipe?: boolean;
  descriptorInputs?: readonly string[];
  channel?: (wire: Duplex, turn: Duplex) => Promise<void>;
}

type ProcessResult = { status: number | null; stdout: string; stderr: string; statusPipe?: string };

/** Preserve both drained output streams when a shell activation is cancelled. */
export class InterruptedProcess extends Error {
  readonly outcome = 'interrupted';

  /** Preserve the controller reason without assigning a synthetic process exit. */
  constructor(
    reason: unknown,
    readonly output: Pick<ProcessResult, 'stdout' | 'stderr'>,
  ) {
    super(reason instanceof Error ? reason.message : String(reason), { cause: reason });
    this.name = 'AbortError';
  }
}

export function nextDescriptor(inputs: readonly string[] = []) {
  return 3 + inputs.length;
}

/** Run a managed host process and retain complete output while forwarding observed data. */
export async function execute(
  command: string,
  args: readonly string[],
  options: ProcessOptions,
): Promise<ProcessResult> {
  options.signal.throwIfAborted();
  for (const file of new Set([options.log, options.stderrLog]))
    if (file) appendFileSync(file, '', { mode: 0o600 });
  const inputs = options.descriptorInputs ?? [];
  if (options.channel && options.captureStatusPipe)
    throw new Error('Conflicting process descriptors');
  const extra = options.channel
    ? (['pipe', 'pipe'] as const)
    : options.captureStatusPipe
      ? (['pipe'] as const)
      : ([] as const);
  const child = spawn(command, args, {
    cwd: options.cwd,
    detached: true,
    env: options.env,
    stdio: ['pipe', 'pipe', 'pipe', ...inputs.map(() => 'pipe' as const), ...extra],
  });
  sendInput(child.stdin, options.input);
  inputs.forEach((input, index) => sendInput(child.stdio[3 + index], input));
  const result = observe(child, options);
  if (!options.channel) return result;
  return withChannel(child, nextDescriptor(inputs), options.channel, result);
}

function sendInput(
  pipe: ChildProcessWithoutNullStreams['stdio'][number] | undefined,
  input?: string | Buffer,
) {
  if (pipe && 'end' in pipe) {
    pipe.on('error', () => {});
    pipe.end(input);
  }
}

/** Await any accepted Host effect even when the invoking pipeline closes early. */
async function withChannel(
  child: ChildProcessWithoutNullStreams,
  fd: number,
  channel: NonNullable<ProcessOptions['channel']>,
  result: Promise<ProcessResult>,
) {
  const wire = child.stdio[fd],
    turn = child.stdio[fd + 1];
  if (!(wire instanceof Duplex && turn instanceof Duplex))
    throw new Error('Missing command descriptors');
  const serving = channel(wire, turn).catch((error: unknown) => {
    if (child.pid) kill(child.pid);
    return { error };
  });
  const exit = await result.finally(() => serving);
  const failure = await serving;
  if (failure) throw failure.error;
  return exit;
}

/** Preserve stream provenance and propagate a failed observer through managed cancellation. */
class ProcessOutput {
  readonly text = { stdout: '', stderr: '' };
  statusPipe = '';
  failure?: unknown;

  /** Attach listeners before process output and retain the requested channel files. */
  constructor(
    child: ChildProcessWithoutNullStreams,
    private readonly options: ProcessOptions,
    private readonly stop: () => void,
  ) {
    this.capture(child.stdout, 'stdout', options.log);
    this.capture(child.stderr, 'stderr', options.stderrLog ?? options.log);
    if (options.captureStatusPipe)
      child.stdio[nextDescriptor(options.descriptorInputs)]?.on(
        'data',
        (bytes: Buffer) => (this.statusPipe += bytes.toString('utf8')),
      );
  }

  /** Decode Unicode across pipe boundaries and retain data before notifying the caller. */
  private capture(stream: Readable, channel: ProcessObservation['channel'], log?: string) {
    const decoder = new StringDecoder('utf8');
    const receive = (bytes?: Buffer) => {
      try {
        if (log && bytes) appendFileSync(log, bytes, { mode: 0o600 });
        const text = bytes ? decoder.write(bytes) : decoder.end();
        if (!text) return;
        if (this.options.captureOutput !== false) this.text[channel] += text;
        this.options.output?.({ channel, text });
      } catch (error) {
        this.failure = error;
        this.stop();
      }
    };
    stream.on('data', receive);
    stream.once('end', () => receive());
  }
}

/** Wait for descendants to release the pipes before reporting completion or an observation failure. */
function observe(child: ChildProcessWithoutNullStreams, options: ProcessOptions) {
  const { signal } = options;
  return new Promise<ProcessResult>((resolve, reject) => {
    const stop = () => {
      if (child.pid) kill(child.pid);
    };
    const output = new ProcessOutput(child, options, stop);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    child.once('error', reject);
    child.once('close', (status) => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) {
        const reason = signal.reason;
        reject(options.retainInterruption ? new InterruptedProcess(reason, output.text) : reason);
      } else if (output.failure !== undefined) reject(output.failure);
      else
        resolve({
          status,
          ...output.text,
          ...(options.captureStatusPipe && { statusPipe: output.statusPipe }),
        });
    });
  });
}

/** Stop the managed process group, including descendants that still hold pipes. */
function kill(pid: number) {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}
