import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, posix } from 'node:path';
import { promisify } from 'node:util';
import type {
  StackObservation,
  StackRequest,
} from '../../../packages/execution/src/test-stack-protocol.js';
import { prepareCompose, stackInputPath, type TestStackConfig } from './test-stack-compose.js';
import { docker as providerDocker } from './docker-host-image.js';

const run = promisify(execFile);
const docker = '/usr/bin/docker';

type Prepared = ReturnType<typeof prepareCompose>;
type Command = Extract<StackRequest, { action: 'exec' }>;

/** Reconcile an isolated Compose project for the existing provider's exact worker lease. */
export class TestStackRuntime {
  private readonly directory: string;
  private readonly manifest: string;
  private readonly provenance: string;
  private engine?: string;

  /** Keep receipts independent even when their declarations use identical service names. */
  constructor(
    private readonly storage: string,
    private readonly project: string,
    private readonly approval: TestStackConfig,
  ) {
    this.directory = join(storage, 'provider-test-stack');
    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    if (realpathSync(this.directory) !== this.directory)
      throw new Error('Invalid provider stack directory');
    this.manifest = join(this.directory, 'compose.json');
    this.provenance = join(this.directory, 'source.json');
  }

  /** Keep one Compose reconciliation in flight, with the broker sharing this receipt's lifetime. */
  async apply(input: StackRequest, signal: AbortSignal): Promise<StackObservation> {
    signal.throwIfAborted();
    if (input.action === 'down') return this.stop(signal);
    if (input.action === 'status' || input.action === 'logs')
      return this.inspect(input.action, signal);
    if (!('source' in input)) throw new Error('Compose operation requires a checked worktree');
    const { prepared, digest } = this.materialize(input.source);
    await this.verifyImages(prepared.images, signal);
    const start = await this.compose(
      ['up', '-d', '--wait', '--remove-orphans', '--no-build', '--pull', 'never'],
      signal,
    );
    const evidence = { source: digest, images: prepared.images };
    if (start.status !== 0)
      return {
        ...evidence,
        status: null,
        output: start.output,
        diagnostic: 'Compose services did not become ready',
      };
    this.discardSupersededSource(digest);
    if (input.action === 'up') return { ...start, ...evidence };
    const executed = await this.exec(input, prepared, signal);
    return { ...executed, ...evidence, output: start.output + executed.output };
  }

  /** Reconcile an old broker and remove only this task's containers, networks and data. */
  async stop(signal = new AbortController().signal): Promise<StackObservation> {
    const result = existsSync(this.manifest)
      ? await this.compose(['down', '--volumes', '--remove-orphans'], signal)
      : { status: 0, output: 'Compose stack is stopped.\n' };
    if (result.status !== 0)
      return { ...result, status: null, diagnostic: 'Compose teardown did not complete' };
    rmSync(this.directory, { recursive: true, force: true });
    return result;
  }

  /** Reuse current runtime state for observations without implicit starts or refreshes. */
  private async inspect(action: 'status' | 'logs', signal: AbortSignal) {
    if (!existsSync(this.manifest)) return { status: 0, output: 'Compose stack is stopped.\n' };
    const evidence: Pick<StackObservation, 'source' | 'images'> = JSON.parse(
      readFileSync(this.provenance, 'utf8'),
    );
    const args = action === 'status' ? ['ps', '--all', '--format', 'json'] : ['logs', '--no-color'];
    const result = await this.compose(args, signal);
    return result.status === 0
      ? { ...result, ...evidence }
      : { ...result, ...evidence, status: null, diagnostic: 'Compose observation failed' };
  }

  /** Copy private source once per digest. A changed bind path recreates source-backed services. */
  private materialize(source: Extract<StackRequest, { action: 'up' }>['source']) {
    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    const input = stackInputPath(this.storage, source.directory);
    const checkpoint = join(this.directory, source.digest);
    if (!existsSync(checkpoint)) this.retainSnapshot(input, checkpoint);
    const prepared = prepareCompose(checkpoint, this.approval);
    writeFileSync(this.manifest, prepared.definition, { mode: 0o600 });
    writeFileSync(
      this.provenance,
      JSON.stringify({ source: source.digest, images: prepared.images }),
      { mode: 0o600 },
    );
    return { prepared, digest: source.digest };
  }

  /** Never reuse an incomplete snapshot after a copy or worker failure. */
  private retainSnapshot(source: string, checkpoint: string) {
    const temporary = mkdtempSync(join(this.directory, 'copy-'));
    const tree = join(temporary, 'source');
    try {
      cpSync(source, tree, {
        recursive: true,
        filter: (path) => {
          const stat = lstatSync(path);
          if (realpathSync(path) !== path || !(stat.isDirectory() || stat.isFile()))
            throw new Error('Compose source contains an unsafe entry');
          return true;
        },
      });
      renameSync(tree, checkpoint);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }

  /** Collect old source only after all services have reconciled their new mounts. */
  private discardSupersededSource(current: string) {
    for (const entry of readdirSync(this.directory))
      if (entry !== current && (/^[a-f0-9]{64}$/.test(entry) || entry.startsWith('copy-')))
        rmSync(join(this.directory, entry), { recursive: true, force: true });
  }

  /** Verify admitted image IDs locally before Docker is allowed to start containers. */
  private async verifyImages(images: Prepared['images'], signal: AbortSignal) {
    for (const image of new Set(Object.values(images))) {
      const result = await this.docker(['image', 'inspect', '--format', '{{.Id}}', image], signal);
      if (result.status || result.output.trim() !== image)
        throw new Error('Approved Compose image is unavailable locally: ' + image);
    }
  }

  /** Confirm the declared command ran rather than reporting a Compose or shell setup exit as red. */
  private async exec(command: Command, prepared: Prepared, signal: AbortSignal) {
    const service = prepared.services[command.service];
    if (!service?.working_dir)
      throw new Error('Compose command service requires an explicit working_dir');
    const cwd = posix.join(service.working_dir, command.cwd);
    if (cwd !== service.working_dir && !cwd.startsWith(service.working_dir + '/'))
      throw new Error('Compose command cwd escapes its declared service workdir');
    const marker = 'ArcNexus command exit ' + randomUUID();
    const result = await this.compose(
      [
        'exec',
        '-T',
        '--workdir',
        cwd,
        '--',
        command.service,
        '/bin/sh',
        '-c',
        observedExit,
        'arc-check',
        marker,
        command.executable,
        ...command.args,
      ],
      signal,
    );
    return result.output.split(/\r?\n/).includes(marker + ' ' + result.status)
      ? result
      : { ...result, status: null, diagnostic: 'Compose did not confirm a declared command exit' };
  }

  /** Prevent ambient .env, contexts and credentials from entering task Compose operations. */
  private compose(args: string[], signal: AbortSignal) {
    return this.docker(
      ['compose', '--project-name', this.project, '--file', this.manifest, ...args],
      signal,
    );
  }

  /** Retain Docker's actual exit and complete diagnostics for the task. */
  private async docker(args: string[], signal: AbortSignal) {
    const engine = (this.engine ??= await providerEngine());
    const options = {
      cwd: this.directory,
      env: {
        PATH: '/usr/bin:/bin',
        DOCKER_HOST: engine,
        COMPOSE_DISABLE_ENV_FILE: '1',
        DOCKER_CONFIG: this.directory,
      },
      signal,
      maxBuffer: Infinity,
      encoding: 'utf8' as const,
    };
    try {
      const result = await run(docker, args, options);
      return { status: 0, output: result.stdout + result.stderr };
    } catch (error) {
      signal.throwIfAborted();
      const failure = error as { code?: number | string; stdout?: string; stderr?: string };
      if (typeof failure.code !== 'number') throw error;
      return { status: failure.code, output: (failure.stdout ?? '') + (failure.stderr ?? '') };
    }
  }
}

/** Use the same local engine as the Launcher while keeping its configuration outside Compose. */
async function providerEngine() {
  const context = process.env.DOCKER_CONTEXT;
  const host = !context && process.env.DOCKER_HOST;
  const engine =
    host ||
    (
      await providerDocker(
        'context',
        'inspect',
        '--format',
        '{{.Endpoints.docker.Host}}',
        ...(context ? [context] : []),
      )
    ).trim();
  if (!engine.startsWith('unix://'))
    throw new Error('Compose test stacks require a local Docker engine');
  return engine;
}

const observedExit = [
  'mark=$1; shift',
  'command -v "$1" >/dev/null || exit 127',
  '"$@"; result=$?',
  'printf "\n%s %s\n" "$mark" "$result"',
  'exit "$result"',
].join('\n');
