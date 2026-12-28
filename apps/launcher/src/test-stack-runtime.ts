import { textDigest } from '../../../packages/foundation/src/index.js';
import { publishedPorts } from './service-ports.js';
import { AssemblyWorker } from './assembly-worker.js';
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
import {
  stackReport,
  type StackObservation,
  type StackProgress,
  type StackRequest,
} from '../../../packages/execution/src/test-stack-protocol.js';
import {
  prepareCompose,
  proofService,
  renderCompose,
  stackInputPath,
  type TestStackConfig,
} from './test-stack-compose.js';
import { TestStackNetworks, TestStackNetworkUnavailable } from './test-stack-networks.js';
import { TestStackBuilder } from './test-stack-build.js';
import { docker as providerDocker } from './docker-host-image.js';
import { verifyPredecessor, type VerifiedPredecessor } from './test-stack-predecessor.js';

const run = promisify(execFile);
const docker = '/usr/bin/docker';

type Prepared = ReturnType<typeof prepareCompose>;
type Sourced = Exclude<Extract<StackRequest, { source: unknown }>, { action: 'verify' }>;
type Command = Extract<Sourced, { action: 'exec' }>;
function serviceRows(output: string) {
  return output
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const up = ['up', '-d', '--wait', '--remove-orphans', '--no-build', '--pull', 'never'];

/** Reconcile an isolated Compose project for the existing provider's exact worker lease. */
export class TestStackRuntime {
  private admitted?: StackObservation['predecessor'];
  private readonly directory: string;
  private readonly manifest: string;
  private readonly provenance: string;
  private readonly builder?: TestStackBuilder;
  private readonly networks: TestStackNetworks;
  private engine?: string;
  private readonly worker?: AssemblyWorker;

  /** Keep receipts independent even when their declarations use identical service names. */
  constructor(
    private readonly storage: string,
    private readonly project: string,
    private readonly approval: TestStackConfig,
    private readonly checkout?: string,
    private readonly revision?: string,
    private readonly image?: string,
    directory?: string,
  ) {
    this.directory = directory ?? join(storage, 'provider-test-stack');
    const docker = (args: string[], signal: AbortSignal) => this.docker(args, signal);
    const { assembly, supervised } = approval;
    if ((assembly || supervised?.length) && image)
      this.worker = new AssemblyWorker(storage, project, image, assembly, docker, supervised);
    this.networks = new TestStackNetworks(project, docker);
    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    if (realpathSync(this.directory) !== this.directory)
      throw new Error('Invalid provider stack directory');
    this.manifest = join(this.directory, 'compose.json');
    this.provenance = join(this.directory, 'source.json');
    if (approval.builder)
      this.builder = new TestStackBuilder(
        this.directory,
        project + '-build',
        approval.builder,
        (args, signal) => this.docker(args, signal),
        approval.npmRegistries,
      );
  }

  /** Persist project locations across interrupted brokers without accepting an agent path. */
  private get prefix() {
    return 'provider-milestone-' + textDigest(this.project) + '-';
  }

  /** Keep source snapshots in shared private storage and every Docker effect in its own project. */
  milestone(identity: string) {
    if (!/^[0-9a-f]{64}$/.test(identity)) throw Error('Invalid milestone identity');
    const name = 'arc-' + textDigest(JSON.stringify([this.project, identity]));
    return new TestStackRuntime(
      this.storage,
      name,
      this.approval,
      this.checkout,
      this.revision,
      this.image,
      join(this.storage, this.prefix + identity),
    );
  }

  /** Use the running milestone declaration and verify the separate provider image pin. */
  proof(image: string) {
    const { services } = JSON.parse(readFileSync(this.manifest, 'utf8'));
    const profile = services[proofService];
    if (!profile?.profiles?.includes('verification') || profile.image !== image)
      throw Error('Missing or mismatched Compose verification database');
    return { project: this.project, manifest: this.manifest, service: proofService };
  }

  /** Enumerate only this authenticated worker's retained projects for safe cleanup after loss. */
  retained() {
    return readdirSync(this.storage)
      .filter((item) => item.startsWith(this.prefix))
      .map((item) => this.milestone(item.slice(this.prefix.length)));
  }

  /** Reserve the captured stack's networks before the worker can claim the receipt. */
  async admit(signal: AbortSignal) {
    if (!this.checkout) return;
    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    const prepared = prepareCompose(this.checkout, this.approval);
    const previous = await this.predecessor(prepared, signal);
    this.admitted = publicBinding(previous);
    await this.networks.reserve(prepared.networks, signal);
  }

  /** Keep one Compose reconciliation in flight, with the broker sharing this receipt's lifetime. */
  async apply(
    input: StackRequest,
    signal: AbortSignal,
    progress?: StackProgress,
    provider?: Parameters<AssemblyWorker['run']>[2],
  ): Promise<StackObservation> {
    signal.throwIfAborted();
    if (input.action === 'verify') {
      if (!this.worker) throw new Error('No approved verification worker');
      mkdirSync(this.directory, { mode: 0o700, recursive: true });
      return this.worker.run(input, signal, provider);
    }
    if (input.action === 'observe') return this.observeServices(input, signal);
    if (input.action === 'down') return this.stop(signal);
    if (input.action === 'status') {
      const status = await this.inspect(input.action, signal);
      return this.admitted ? { ...status, predecessor: this.admitted } : status;
    }
    if (input.action === 'logs') return this.inspect(input.action, signal);
    if (!('source' in input)) throw new Error('Compose operation requires a checked worktree');
    return this.reconcile(input, signal, progress);
  }

  /** Resolve candidate images before changing the configuration of any running service. */
  private async reconcile(
    input: Sourced,
    signal: AbortSignal,
    progress?: StackProgress,
  ): Promise<StackObservation> {
    const { prepared, digest } = this.materialize(input.source);
    if ('service' in input && !Object.hasOwn(prepared.services, input.service))
      throw new Error('Compose service is outside this task stack: ' + input.service);
    const predecessor = await this.predecessor(prepared, signal);
    const networks = await this.networks
      .reserve(prepared.networks, signal)
      .then((bindings) => ({ bindings }))
      .catch((error: unknown) => {
        if (!(error instanceof TestStackNetworkUnavailable)) throw error;
        return stackUnavailable(error.message, '');
      });
    if ('status' in networks) return networks;
    const { images, output } = await this.resolveImages(prepared, signal);
    const evidence = { source: digest, images, predecessor: publicBinding(predecessor) };
    this.recordConfiguration(prepared, evidence, networks.bindings, predecessor);
    const start = await this.compose(up, signal);
    if (start.status !== 0)
      return { ...evidence, ...stackUnavailable('Compose startup failed', start.output, output) };
    this.discardSupersededSource(digest);
    const result = await this.applyReady(input, prepared, signal, evidence, progress);
    const provenance = predecessor
      ? 'ArcNexus verified predecessor ' + JSON.stringify(predecessor.provenance) + '\n'
      : '';
    return { ...result, ...evidence, output: provenance + output + start.output + result.output };
  }

  /** Bind the trusted optional build to the captured revision and one declared service. */
  private predecessor(prepared: Prepared, signal: AbortSignal) {
    const approval = this.approval.predecessor;
    if (!approval || approval.revision !== this.revision || !this.checkout) return;
    if (!Object.hasOwn(prepared.services, approval.service))
      throw new Error('Predecessor service is outside this task stack: ' + approval.service);
    return verifyPredecessor(this.directory, this.checkout, approval, signal);
  }

  /** Run or restart only the service named by the captured operation. */
  private async applyReady(
    input: Sourced,
    prepared: Prepared,
    signal: AbortSignal,
    evidence: StackIdentity,
    progress?: StackProgress,
  ) {
    if (input.action === 'exec') return this.exec(input, prepared, signal, evidence, progress);
    if (input.action === 'up') return { status: 0, output: '' };
    if (input.action === 'rebuild')
      return this.compose([...up, '--force-recreate', '--no-deps', '--', input.service], signal);
    const restart = await this.compose(['restart', '--no-deps', '--', input.service], signal);
    if (restart.status !== 0) return stackUnavailable('Compose restart failed', restart.output);
    const wait = await this.compose(up, signal);
    const output = restart.output + wait.output;
    return wait.status === 0
      ? { status: 0, output }
      : stackUnavailable('Compose startup failed after restart', output);
  }

  /** Reconcile an old broker and remove only this task's containers, networks and data. */
  async stop(signal = new AbortController().signal): Promise<StackObservation> {
    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    await this.worker?.remove();
    const result = existsSync(this.manifest)
      ? await this.compose(['down', '--volumes', '--remove-orphans'], signal)
      : { status: 0, output: 'Compose stack is stopped.\n' };
    if (result.status !== 0)
      return { ...result, status: null, diagnostic: 'Compose teardown did not complete' };
    const networkOutput = await this.networks.release(signal);
    const buildOutput = await this.builder?.close(signal);
    rmSync(this.directory, { recursive: true, force: true });
    return { ...result, output: result.output + networkOutput + (buildOutput ?? '') };
  }

  /** Restrict observations to explicitly granted names within the already bound project. */
  private async observeServices(
    input: Extract<StackRequest, { action: 'observe' }>,
    signal: AbortSignal,
  ) {
    if (!existsSync(this.manifest)) throw Error('Development services are not running');
    const { images: services } = JSON.parse(readFileSync(this.provenance, 'utf8'));
    for (const name of input.services)
      if (!Object.hasOwn(services, name)) throw Error('Unknown development service: ' + name);
    const args =
      input.kind === 'logs' ? ['logs', '--no-color'] : ['ps', '--all', '--format', 'json'];
    const result = await this.compose([...args, '--', ...input.services], signal);
    if (result.status !== 0 || input.kind === 'logs') return result;
    const rows = serviceRows(result.output);
    const entries = await Promise.all(
      rows.map(async ({ Service, Health, State, Status, ID }) => {
        if (!input.services.includes(Service)) throw Error('Unbound service response');
        if (input.kind === 'ps') return { service: Service, id: ID, state: State, status: Status };
        if (input.kind === 'health')
          return { service: Service, state: State, health: Health || null };
        const ports = await publishedPorts(this.approval.loopback, Service, (args) =>
          this.compose(args, signal),
        );
        return { service: Service, host: Service, ports };
      }),
    );
    return { ...result, output: JSON.stringify(entries) };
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
    return { prepared, digest: source.digest };
  }

  /** Retain the exact local image selection that the subsequent Compose command uses. */
  private recordConfiguration(
    prepared: Prepared,
    evidence: StackIdentity,
    networks: Parameters<typeof renderCompose>[2],
    predecessor?: VerifiedPredecessor,
  ) {
    writeFileSync(this.manifest, renderCompose(prepared, evidence.images, networks, predecessor), {
      mode: 0o600,
    });
    writeFileSync(this.provenance, JSON.stringify(evidence), { mode: 0o600 });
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
  private async resolveImages(prepared: Prepared, signal: AbortSignal) {
    const entries: [string, string][] = [];
    let output = '';
    for (const [name, service] of Object.entries(prepared.services)) {
      if (service.image) {
        const image = service.image;
        const result = await this.docker(
          ['image', 'inspect', '--format', '{{.Id}}', image],
          signal,
        );
        if (result.status || result.output.trim() !== image)
          throw new Error('Approved Compose image is unavailable locally: ' + image);
        entries.push([name, image]);
      } else {
        const built = await this.builder!.build(name, service.build!, signal);
        entries.push([name, built.image]);
        output += built.output;
      }
    }
    return { images: Object.fromEntries(entries), output };
  }

  /** Confirm the declared command ran rather than reporting a Compose or shell setup exit as red. */
  private async exec(
    command: Command,
    prepared: Prepared,
    signal: AbortSignal,
    evidence: StackIdentity,
    progress?: StackProgress,
  ) {
    const cwd = serviceDirectory(command, prepared);
    const marker = randomUUID();
    progress?.({ serviceCwd: cwd, source: evidence.source, images: evidence.images });
    const result = await this.compose(execArguments(command, cwd, marker), signal, progress);
    return stackReport(result.output, result.status, marker) !== undefined
      ? { ...result, serviceCwd: cwd }
      : { ...result, status: null, diagnostic: 'Compose did not confirm a declared command exit' };
  }

  /** Prevent ambient .env, contexts and credentials from entering task Compose operations. */
  private compose(args: string[], signal: AbortSignal, progress?: StackProgress) {
    return this.docker(
      ['compose', '--project-name', this.project, '--file', this.manifest, ...args],
      signal,
      progress,
    );
  }

  /** Retain Docker's actual exit and complete diagnostics for the task. */
  private async docker(args: string[], signal: AbortSignal, progress?: StackProgress) {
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
      const job = run(docker, args, options);
      if (progress) {
        job.child.stdout?.setEncoding('utf8').on('data', progress);
        job.child.stderr?.setEncoding('utf8').on('data', progress);
      }
      const result = await job;
      return { status: 0, output: result.stdout + result.stderr };
    } catch (error) {
      signal.throwIfAborted();
      const failure = error as { code?: number | string; stdout?: string; stderr?: string };
      if (typeof failure.code !== 'number') throw error;
      return { status: failure.code, output: (failure.stdout ?? '') + (failure.stderr ?? '') };
    }
  }
}

/** A startup refusal has an infrastructure diagnostic and no observed test exit. */
function stackUnavailable(message: string, output: string, preparation = '') {
  const detail = output
    .trim()
    .split(/\r?\n/)
    .findLast((line) => line.trim());
  return {
    status: null,
    providerFailure: 'test-stack' as const,
    output: preparation + output,
    diagnostic: detail ? message + ': ' + detail.trim() : message,
  };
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
  'printf "\nArcNexus command exit %s %s\n" "$mark" "$result"',
  'exit "$result"',
].join('\n');

function serviceDirectory(command: Command, prepared: Prepared) {
  const service = prepared.services[command.service]?.settings;
  if (!service?.working_dir)
    throw new Error('Compose command service requires an explicit working_dir');
  const cwd = posix.join(service.working_dir, command.cwd);
  if (cwd !== service.working_dir && !cwd.startsWith(service.working_dir + '/'))
    throw new Error('Compose command cwd escapes its declared service workdir');
  return cwd;
}

function execArguments(command: Command, cwd: string, marker: string) {
  return [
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
  ];
}

type StackIdentity = Required<Pick<StackObservation, 'source' | 'images'>>;

/** Retain approved provenance without revealing archive or Launcher storage paths. */
function publicBinding(value?: VerifiedPredecessor) {
  if (value) return { service: value.service, ...value.provenance };
}
