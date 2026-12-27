import { serviceScope } from './contribution-context.js';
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
  milestone: text.optional(),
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

export const inapplicableAssignment =
  'Reconcile inapplicable PostgreSQL evidence before redispatch';

/** Only a trusted Host binding can supply these services. No path belongs to the demand. */
export interface PostgreSQLBinding {
  declaration?: Declaration;
  admission?: {
    project: string;
    receipt: string;
    provider: string;
    reconcile(
      scope: Pick<Declaration, 'owner' | 'activity' | 'command' | 'milestone'>,
      journal: HostTask['journal'],
    ): Promise<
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
  baseline = false,
) {
  const binding = task.config.postgresql;
  const commands = [...shell.verification, ...(shell.optionalChecks ?? [])];
  const declared = commands.filter((command) => shell.postgresqlChecks?.includes(command));
  if (!declared.length) {
    if (binding?.declaration && commands.includes(binding.declaration.command))
      throw new UnavailableCheck('Undeclared PostgreSQL verification assignment');
    return;
  }
  const service = binding?.admission;
  if (!scope || !service || service.project !== task.capture.source.remote)
    throw new UnavailableCheck('Missing trusted PostgreSQL preparation');
  const checks = new Map<string, PrivateCheck>();
  const { environment } = shell;
  const expected = binding.declaration;
  for (const command of declared)
    checks.set(
      command,
      await bindCheck(task, scope, environment, command, service, expected, baseline),
    );
  return checks;
}

/** Bind a fresh attempt to the actual exported snapshot and captured input identities. */
export class PrivateCheck {
  private readonly id = randomUUID();
  private readonly attempt = randomUUID();
  private readonly fixture = randomUUID();

  /** Use one fresh attempt per admitted check. */
  constructor(
    private task: HostTask,
    private demand: Omit<Declaration, 'candidate'> & { candidate?: string },
    private service: Admission,
    private reconcile: Awaited<ReturnType<Admission['reconcile']>>,
    private baseline = false,
  ) {
    restoreObservation(task, demand.command, reconcile);
  }

  /** Bind the exact inputs before preparation. */
  identity(inputs: Inputs) {
    const { receipt, authority, owner, activity, provider, runtime, command } = this.demand;
    const candidate = this.demand.candidate ?? inputs.source;
    if (inputs.source !== candidate || inputs.authority !== authority || inputs.runtime !== runtime)
      throw new UnavailableCheck('Changed PostgreSQL verification inputs');
    const current = {
      id: this.id,
      ...(this.demand.milestone && { milestone: this.demand.milestone }),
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
      .observations<{ command?: CommandObservation; baselineCommand?: CommandObservation }>()
      .map((e) => (this.baseline ? e.baselineCommand : e.command))
      .findLast((c) => c?.log === log);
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
  async execute(
    request: Request,
    assignment: RequiredCheckAssignment,
    supervised?: () => Promise<Exit>,
  ) {
    this.task.journal.assertWriter();
    if (assignment.id !== this.id) throw new UnavailableCheck(inapplicableAssignment);
    const confirmed = await this.service.assign(structuredClone(assignment));
    if (!isDeepStrictEqual(confirmed, assignment))
      throw new UnavailableCheck('Mismatched PostgreSQL assignment');
    const observation = await this.observe(request, assignment, supervised);
    if (!existsSync(request.log))
      appendFileSync(request.log, observation.exit.diagnostic ?? 'Unavailable', { mode: 0o600 });
    this.task.retainArtifact(request.log);
    const result = {
      assignment,
      outcome: { ...observation.outcome, evidence: [digest(readFileSync(request.log))] },
      artifacts: [request.log],
    };
    return { ...observation.exit, contribution: result };
  }

  /** Keep the verified process observation separate from acceptance until the fenced commit. */
  async complete(event: CommandObservation) {
    const result = event.contribution!;
    if (event.status !== null && !event.diagnostic)
      this.task.note({ pendingPostgresObservation: event, baselineOnly: this.baseline });
    const contribution = await this.service.complete(structuredClone(result));
    if (!isDeepStrictEqual(result, contribution))
      throw new UnavailableCheck('Mismatched PostgreSQL completion');
  }

  /** Dispose the owned server on every process and preparation path. */
  private async observe(
    request: Request,
    assignment: RequiredCheckAssignment,
    supervised?: () => Promise<Exit>,
  ) {
    const start = performance.now();
    let phase: 'setup-failed' | 'unavailable' = 'setup-failed';
    let result: { exit: Exit; outcome: Outcome };
    try {
      const socket = await this.prepare(assignment, request.signal);
      phase = 'unavailable';
      this.task.journal.assertWriter();
      this.record(assignment, 'prepared');
      const exit = supervised ? await supervised() : await runConfinedCheck({ ...request, socket });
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
    const terminal = result.outcome.kind === 'cleanup-failed' ? 'cleanup-failed' : 'disposed';
    this.record(assignment, terminal, result.outcome);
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

// Node reports these totals after the final test. Non-test checks have no counters.
function testCounts(stdout: string) {
  const totals = [...stdout.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$/gm)];
  if (!totals.length) return;
  const counts = new Map(totals.map(([, name, value]) => [name, Number(value)]));
  const { tests, pass, fail, cancelled, skipped, todo } = Object.fromEntries(counts);
  if (
    totals.length !== counts.size ||
    [tests, pass, fail, cancelled, skipped, todo].includes(undefined)
  )
    throw new Error('Incomplete or ambiguous PostgreSQL test summary');
  return {
    total: tests!,
    passed: pass!,
    failed: fail!,
    cancelled: cancelled!,
    skipped: skipped!,
    todo: todo!,
  };
}

function observed(exit: Exit): { exit: Exit; outcome: Outcome } {
  const tests = testCounts(exit.stdout);
  if (tests && (!tests.total || tests.skipped || tests.cancelled || tests.todo)) {
    return {
      exit: {
        ...exit,
        status: null,
        diagnostic: 'Incomplete PostgreSQL tests (exit ' + exit.status + ')',
      },
      outcome: { kind: 'skipped', exit: null, tests },
    };
  }
  const status = exit.status;
  return {
    exit,
    outcome: {
      kind: status === null ? 'unavailable' : status === 0 ? 'passed' : 'failed',
      exit: status,
      ...(tests && { tests }),
    },
  };
}

function providerIdentity(task: HostTask, service: Admission) {
  return {
    project: service.project,
    receipt: service.receipt,
    provider: service.provider,
    authority: task.capture.source.revision,
    runtime: JSON.stringify(task.config.runtime),
  };
}

async function bindCheck(
  task: HostTask,
  scope: { owner: string; activity: string },
  environment: string,
  command: string,
  service: Admission,
  expected?: Declaration,
  baseline = false,
) {
  const milestone = serviceScope();
  const context = {
    ...(milestone && { milestone }),
    owner: scope.owner,
    activity: scope.activity,
    command,
    environment,
    ...providerIdentity(task, service),
  };
  if (
    expected &&
    (!declaration.safeParse(expected).success ||
      !isDeepStrictEqual({ ...context, candidate: expected.candidate }, expected))
  )
    throw new UnavailableCheck('Foreign PostgreSQL verification assignment');

  const reconcile = await service.reconcile(context, task.journal);
  const demand = { ...context, candidate: expected?.candidate };
  return new PrivateCheck(task, demand, service, reconcile, baseline);
}

interface ObservationHistory {
  pendingPostgresObservation?: CommandObservation;
  baselineOnly?: boolean;
  command?: CommandObservation;
  baselineCommand?: CommandObservation;
}

/** Only a replacement writer may complete the gap between the database commit and local acknowledgement. */
function restoreObservation(
  task: HostTask,
  command: string,
  reconcile: Awaited<ReturnType<Admission['reconcile']>>,
) {
  if (!task.journal.retained) return;
  const history = task.observations<ObservationHistory>();
  const pending = history.findLast(
    ({ pendingPostgresObservation: pending }) =>
      pending?.command === command && pending.inputs.postgresql?.milestone === serviceScope(),
  );
  const event = pending?.pendingPostgresObservation;
  const required = event?.inputs.postgresql;
  if (
    !event ||
    !required ||
    !task.journal.retainsRun(required.run) ||
    required.execution !== task.taskID
  )
    return;
  const saved = reconcile(required)?.recover;
  if (!saved || !isDeepStrictEqual(saved, event.contribution)) return;
  task.restoreArtifact(event.log, event.digest);
  if (!history.some((item) => recordsCheck(item, required.id))) {
    task.journal.assertWriter();
    task.note(pending?.baselineOnly ? { baselineCommand: event } : { command: event });
  }
}

function recordsCheck(item: ObservationHistory, id: string) {
  return (item.command ?? item.baselineCommand)?.contribution?.assignment.id === id;
}
