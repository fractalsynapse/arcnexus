import { digest } from './edits.js';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, existsSync, lstatSync, realpathSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { RequiredCheckAssignment, RequiredCheckResult } from '../../coordination/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { runConfinedCheck, UnavailableCheck } from './check.js';
import type { CommandObservation } from './command-checks.js';
import type { HostTask } from './index.js';

const text = z.string().regex(/\S/);
const declaration = z.strictObject({
  project: text,
  receipt: text,
  provider: text,
  runtime: text,
  authority: text,
  candidate: text,
  environment: text,
  owner: text,
  activity: text,
  command: text,
});
type Declaration = z.infer<typeof declaration>;

/** Only a trusted Host binding can supply these services. No path belongs to the demand. */
export interface PostgreSQLBinding {
  declaration: Declaration;
  admission?: {
    project: string;
    receipt: string;
    provider: string;
    reconcile(): Promise<
      (
        input: RequiredCheckAssignment,
      ) => { hold?: string; recover?: RequiredCheckResult } | undefined
    >;
    assign(input: RequiredCheckAssignment): Promise<RequiredCheckAssignment>;
    prepare(
      input: RequiredCheckAssignment,
      signal: AbortSignal,
    ): Promise<{ fixture: string; socket: string }>;
    dispose(input: RequiredCheckAssignment): Promise<void>;
    complete(result: RequiredCheckResult): Promise<RequiredCheckResult>;
  };
}

type Admission = NonNullable<PostgreSQLBinding['admission']>;
type Request = Parameters<typeof runConfinedCheck>[0];
type Inputs = CommandObservation['inputs'];
type Exit = Awaited<ReturnType<typeof runConfinedCheck>>;
type Outcome = RequiredCheckResult['outcome'];

export async function privateCheck(
  task: HostTask,
  shell: ReturnType<HostTask['capture']['inspect']>['grants']['shell'],
  scope?: { owner: string; activity: string },
) {
  const binding = task.config.postgresql;
  if (!binding) return;
  const demand = declaration.safeParse(binding.declaration);
  const service = binding.admission;
  const commands = [...shell.verification, ...(shell.optionalChecks ?? [])];
  if (demand.success && !commands.includes(demand.data.command)) return;
  if (!demand.success || !service)
    throw new UnavailableCheck('Missing trusted PostgreSQL preparation');
  const d = demand.data;
  if (
    d.project !== task.capture.source.remote ||
    d.project !== service.project ||
    d.receipt !== service.receipt ||
    d.provider !== service.provider ||
    d.authority !== task.capture.source.revision ||
    d.runtime !== JSON.stringify(task.config.runtime) ||
    d.environment !== shell.environment ||
    d.owner !== scope?.owner ||
    d.activity !== scope.activity
  )
    throw new UnavailableCheck('Foreign PostgreSQL verification assignment');
  return new PrivateCheck(task, d, service, await service.reconcile());
}

/** Bind a fresh attempt to the actual exported snapshot and captured input identities. */
export class PrivateCheck {
  private readonly id = randomUUID();
  private readonly attempt = randomUUID();
  private readonly fixture = randomUUID();

  /** Use one fresh attempt per admitted check. */
  constructor(
    private task: HostTask,
    readonly demand: Declaration,
    private service: Admission,
    private reconcile: Awaited<ReturnType<Admission['reconcile']>>,
  ) {}

  /** Bind the exact inputs before preparation. */
  identity(inputs: Inputs) {
    const { receipt, candidate, authority, owner, activity, provider, runtime, command } =
      this.demand;
    if (inputs.source !== candidate || inputs.authority !== authority || inputs.runtime !== runtime)
      throw new UnavailableCheck('Changed PostgreSQL verification inputs');
    const current = {
      id: this.id,
      attempt: this.attempt,
      fixture: this.fixture,
      receipt,
      candidate,
      authority,
      owner,
      activity,
      provider,
      runtime,
      execution: this.task.taskID,
      run: this.task.journal.run,
      check: { command, input: privateInput(inputs) },
    };
    const previous = this.reconcile(current);
    if (previous?.hold) throw new UnavailableCheck(previous.hold);
    return previous?.recover ? this.recover(previous.recover) : current;
  }

  /** Match the acknowledged contribution and its retained bytes before attempting reuse. */
  private recover(saved: RequiredCheckResult) {
    const log = saved.artifacts[0]!;
    const event = this.task
      .observations<{ command?: CommandObservation }>()
      .findLast(({ command }) => command?.log === log)?.command;
    const bytes = this.task.journal.readArtifact(log);
    if (
      !event ||
      !isDeepStrictEqual(event.contribution, saved) ||
      !bytes ||
      digest(bytes) !== event.digest
    )
      throw new UnavailableCheck(
        'Reconcile incomplete PostgreSQL completion evidence: ' + saved.assignment.attempt,
      );
    return saved.assignment;
  }

  /** Persist the original artifact before completing its fenced assignment. */
  async execute(request: Request, assignment: RequiredCheckAssignment) {
    this.task.journal.assertWriter();
    if (assignment.id !== this.id)
      throw new UnavailableCheck('Reconcile inapplicable PostgreSQL evidence before redispatch');
    const confirmed = await this.service.assign(structuredClone(assignment));
    if (!isDeepStrictEqual(confirmed, assignment))
      throw new UnavailableCheck('Mismatched PostgreSQL assignment');
    const observation = await this.observe(request, assignment);
    if (!existsSync(request.log))
      appendFileSync(request.log, observation.exit.diagnostic ?? 'Unavailable', { mode: 0o600 });
    this.task.retainArtifact(request.log);
    const result = {
      assignment,
      outcome: { ...observation.outcome, evidence: [digest(readFileSync(request.log))] },
      artifacts: [request.log],
    };
    const contribution = await this.service.complete(structuredClone(result));
    if (!isDeepStrictEqual(result, contribution))
      throw new UnavailableCheck('Mismatched PostgreSQL completion');
    return { ...observation.exit, contribution };
  }

  /** Dispose the owned server on every process and preparation path. */
  private async observe(request: Request, assignment: RequiredCheckAssignment) {
    const start = performance.now();
    let phase: 'setup-failed' | 'unavailable' = 'setup-failed';
    let result: { exit: Exit; outcome: Outcome };
    try {
      const socket = await this.prepare(assignment, request.signal);
      phase = 'unavailable';
      this.task.journal.assertWriter();
      this.record(assignment, 'prepared');
      const exit = await runConfinedCheck({ ...request, socket });
      result = observed(exit);
      this.record(assignment, 'process', result.outcome);
    } catch (error) {
      result = failure(request.signal.aborted ? 'interrupted' : phase, error, start);
    } finally {
      try {
        await this.service.dispose(structuredClone(assignment));
      } catch (error) {
        result = failure('cleanup-failed', error, start);
      }
    }
    this.record(
      assignment,
      result.outcome.kind === 'cleanup-failed' ? 'cleanup-failed' : 'disposed',
      result.outcome,
    );
    result.exit.durationMs = Math.round(performance.now() - start);
    return result;
  }

  /** Validate the opaque fixture before passing its only socket to confinement. */
  private async prepare(assignment: RequiredCheckAssignment, signal: AbortSignal) {
    this.record(assignment, 'preparing');
    const prepared = await this.service.prepare(structuredClone(assignment), signal);
    const { socket } = prepared;
    if (
      prepared.fixture !== assignment.fixture ||
      realpathSync(socket) !== socket ||
      !lstatSync(socket).isSocket()
    )
      throw new Error('Invalid private PostgreSQL socket');
    return socket;
  }

  /** Journal phases separately so cleanup failures cannot hide an attempted process. */
  private record({ id, fixture }: RequiredCheckAssignment, phase: string, outcome?: Outcome) {
    this.task.note({ postgresql: { id, fixture, phase, outcome } });
  }
}

function failure(kind: Outcome['kind'], error: unknown, start: number) {
  const diagnostic = 'PostgreSQL ' + kind + ': ' + String(error);
  return {
    outcome: { kind, exit: null },
    exit: {
      diagnostic,
      status: null,
      stdout: '',
      stderr: '',
      durationMs: performance.now() - start,
    },
  };
}

export function privateInput(inputs: Inputs) {
  const { postgresql, ...context } = inputs;
  return textDigest(JSON.stringify(context));
}

function observed(exit: Exit): { exit: Exit; outcome: Outcome } {
  const status = exit.status;
  return {
    exit,
    outcome: {
      kind: status === null ? 'unavailable' : status === 0 ? 'passed' : 'failed',
      exit: status,
    },
  };
}
