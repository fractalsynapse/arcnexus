import { VerificationReceipt, type Docker } from './verification-receipt.js';
import { randomUUID } from 'node:crypto';
import type { PostgreSQLBroker } from './postgresql-broker.js';
import type { TestStackConfig } from './test-stack-compose.js';
import { isDeepStrictEqual } from 'node:util';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type {
  StackRequest,
  StackObservation,
} from '../../../packages/execution/src/test-stack-protocol.js';
import { withHostPolicy } from './host-policy.js';
import { stackInputPath } from './test-stack-compose.js';

type Verification = Extract<StackRequest, { action: 'verify' }>;

interface Launch {
  source: string;
  deps: string;
  request: Verification;
  socket?: string;
  receipts: VerificationReceipt;
  key: string;
  signal: AbortSignal;
}

/** Run only the operator-selected assembled check in a disposable, offline sibling. */
export class AssemblyWorker {
  private readonly label: string;

  /** Bind one launcher lease and immutable image to its configured command. */
  constructor(
    private readonly storage: string,
    project: string,
    private readonly image: string,
    private readonly command: string | undefined,
    private readonly docker: Docker,
    private readonly approved: NonNullable<TestStackConfig['supervised']> = [],
  ) {
    this.label = 'io.arcnexus.assembly=' + project;
  }

  /** Bind the lease before looking up a path or creating a container. */
  private authorize(
    { supervision, assignment, command, source }: Verification,
    provider?: Pick<PostgreSQLBroker, 'socketFor'>,
  ) {
    const match = supervision
      ? this.approved.some((entry) => isDeepStrictEqual(entry, { ...supervision, command }))
      : command === this.command;
    if (
      !match ||
      Boolean(assignment) !== Boolean(supervision?.fixture) ||
      !/^sha256:[a-f0-9]{64}$/.test(this.image)
    )
      throw new Error('Verification requires the approved command and pinned base image');
    if (!assignment) return;
    if (
      !provider ||
      assignment.check.command !== command ||
      assignment.candidate !== source.digest ||
      assignment.owner !== supervision?.owner ||
      assignment.activity !== supervision.activity
    )
      throw new Error('Unmatched PostgreSQL verification scope');
    const socket = provider.socketFor(assignment);
    if (socket.includes(',') || realpathSync(socket) !== socket || !lstatSync(socket).isSocket())
      throw new Error('Invalid verification socket');
    return socket;
  }

  /** Mount only the checked export and its prepared dependencies, both read-only. */
  async run(
    request: Verification,
    signal: AbortSignal,
    provider?: Pick<PostgreSQLBroker, 'socketFor'>,
  ): Promise<StackObservation> {
    const socket = this.authorize(request, provider);
    const source = stackInputPath(this.storage, request.source.directory);
    const deps = join(this.storage, 'dependencies', request.dependencies, 'node_modules');
    if (realpathSync(deps) !== deps || [deps, source].some((path) => path.includes(',')))
      throw new Error('Unsafe verification mount');
    const receipts = new VerificationReceipt(this.storage, this.label, this.docker);
    const key = receipts.key(request, this.image);
    await receipts.reconcile(signal, key);
    await this.remove();
    const recovered = receipts.read(key);
    if (recovered) return recovered;
    return this.launch({ source, deps, request, socket, receipts, key, signal });
  }

  /** Register the exact Docker identity before starting any candidate process. */
  private async launch(input: Launch) {
    const { source, deps, request, socket, receipts, key, signal } = input;
    const token = randomUUID();
    try {
      const created = await withHostPolicy((policy) =>
        this.docker(this.create(policy, source, deps, request, token, socket), signal),
      );
      const id = created.output.trim();
      if (created.status !== 0 || !/^[a-f0-9]{64}$/.test(id))
        throw new Error('Verification container creation failed: ' + created.output);
      const guest = { id, token, key };
      receipts.start(guest);
      const result = await this.observe(id, signal);
      if (result.status === null) return result;
      const confirmed = receipts.seal(guest, result.status, result.output);
      if (!confirmed) throw Error('Incomplete verification transcript');
      receipts.forget();
      return confirmed;
    } finally {
      await this.remove();
    }
  }

  /** Use fixed guest destinations and no network or host control interfaces. */
  private create(
    policy: string[],
    source: string,
    deps: string,
    request: Verification,
    token: string,
    socket?: string,
  ) {
    return [
      'create',
      '--pull=never',
      '--env',
      'ARC_COMPLETION=' + token,
      '--label',
      this.label,
      ...policy,
      '--network=none',
      '--read-only',
      ...guestMounts(source, deps, socket),
      '--workdir=/workspace',
      '--entrypoint=/bin/sh',
      this.image,
      '-ec',
      prepare,
      'assembly',
      request.source.digest,
      ...request.command.split(' '),
    ];
  }

  /** Confirm Docker reported the exit of this exact guest. */
  private async observe(id: string, signal: AbortSignal): Promise<StackObservation> {
    const started = await this.docker(['start', '--attach', id], signal);
    const state = await this.docker(['inspect', '--format', '{{json .State}}', id], signal);
    const exit = state.status === 0 && JSON.parse(state.output);
    if (
      exit.Status !== 'exited' ||
      exit.OOMKilled ||
      exit.Error ||
      exit.ExitCode !== started.status
    )
      return {
        status: null,
        output: started.output,
        providerFailure: 'test-stack',
        diagnostic: 'Unconfirmed verification exit: ' + state.output,
      };
    return started;
  }

  /** Reap disconnected workers before another invocation under this receipt. */
  async remove() {
    const signal = new AbortController().signal;
    const receipts = new VerificationReceipt(this.storage, this.label, this.docker);
    await receipts.reconcile(signal);
    receipts.forget();
    const found = await this.docker(
      ['ps', '-aq', '--no-trunc', '--filter', 'label=' + this.label],
      signal,
    );
    if (found.status !== 0) throw new Error(found.output);
    if (!found.output.trim()) return;
    const ids = found.output.trim().split('\n');
    if (ids.some((id) => !/^[a-f0-9]{64}$/.test(id)))
      throw new Error('Unknown verification container');
    const result = await this.docker(['rm', '-fv', ...ids], signal);
    if (result.status !== 0) throw new Error(result.output);
  }
}

/** Supply local fixture history without exposing the checkout, remotes or credentials. */
const prepare = [
  'export HOME=/tmp GIT_CONFIG_NOSYSTEM=1 GIT_OPTIONAL_LOCKS=0',
  'cp -R /source/. .',
  'test ! -e .git && test ! -e node_modules || exit 1',
  'git init -q',
  'git add -f -- .',
  'git -c user.name=Verification -c user.email=verification@example.invalid commit -qm Snapshot',
  'mkdir node_modules',
  'exec node /app/dist/apps/host/src/assembly-output.js "$@" 2>&1',
].join('\n');

function guestMounts(source: string, deps: string, socket?: string) {
  const bind = (source: string, target: string) => [
    '--mount',
    'type=bind,src=' + source + ',dst=' + target + ',readonly',
  ];
  return [
    '--tmpfs',
    '/tmp:exec',
    '--tmpfs',
    '/workspace:exec,uid=1000,gid=1000',
    '--tmpfs',
    '/control:uid=1000,gid=1000',
    ...bind(source, '/source'),
    ...bind(deps, '/dependencies'),
    ...(socket ? ['--env=ARC_PRIVATE_CHECK=postgresql', ...bind(socket, '/postgres.sock')] : []),
  ];
}
