import { landedOperations } from '../../architecture/src/index.js';
import {
  hostTask,
  landedCheckAuthority,
  verifyLandedChecks,
  type Execution,
  type HostTask,
} from '../../execution/src/index.js';
import { checkMatches } from '../../foundation/src/index.js';
import type { TaskObserver, TaskOutcome, Workflow } from '../../workflow/src/index.js';
import {
  liveProductionChecks,
  validateObservation,
  type FailedProductionCheck,
  type ProductionBinding,
  type ProductionObservation,
} from './production-observation.js';
import {
  blocked,
  incidentView,
  openIncident,
  ProductionHistory,
  retainFailures,
  retainObservation,
  type IncidentRecord,
  type ProductionResult,
} from './production-journal.js';

type ProductionRead = { release: ProductionObservation; head?: string } | { reason: string };

type Attempt = {
  id: string;
  task: HostTask;
  signal: AbortSignal;
  observer: TaskObserver;
  retry: boolean;
};

const silentObserver: TaskObserver = { progress() {} };

/** Verify only externally authorized production releases and route recovery through Workflow. */
export class ProductionRelease {
  /** Only a trusted Host composition supplies the production observation authority. */
  constructor(
    private readonly binding: ProductionBinding,
    private readonly execution: Pick<Execution, 'admit'>,
    private readonly workflow: Pick<Workflow, 'run'>,
  ) {}

  /** Observe a named authorization through the configured read-only binding. */
  observe(id: string, signal: AbortSignal, observer = silentObserver) {
    return this.inspect(id, signal, observer, false);
  }

  /** Recheck a retained production observation without issuing any publication effect. */
  retry(id: string, signal: AbortSignal, observer = silentObserver) {
    return this.inspect(id, signal, observer, true);
  }

  /** Keep all releases to a production target under one existing durable Host writer. */
  private async inspect(id: string, signal: AbortSignal, observer: TaskObserver, retry: boolean) {
    if (!id.trim()) return blocked(id, 'An exact production release identity is required.');
    const session = await this.admit(signal);
    if ('kind' in session)
      return blocked(
        id,
        'reason' in session ? session.reason : 'Production observation admission is unavailable.',
      );
    const task = hostTask(session);
    const active = task.signal ? AbortSignal.any([signal, task.signal]) : signal;
    let result: ProductionResult;
    try {
      this.assertTarget(task);
      result = await this.verify({ task, id, signal: active, observer, retry });
    } catch (error) {
      try {
        finishInterruptedObservation(task, active);
      } finally {
        task.close();
      }
      throw error;
    }
    try {
      task.note({ productionResult: result });
      task.finish(taskResult(result));
      return result;
    } finally {
      task.close();
    }
  }

  /** Admit stable target observations on the same Host writer used by the corrective task. */
  private admit(signal: AbortSignal) {
    const { directory, target } = this.binding;
    return this.execution.admit(
      {
        directory,
        goal: `Observe production releases on ${target}`,
        scope: `production:observation:${target}`,
        productionObservation: true,
      },
      signal,
    );
  }

  /** Recover a retained incident admission before asking the external provider again. */
  private async verify(attempt: Attempt) {
    const { task, id, signal, observer, retry } = attempt;
    const history = new ProductionHistory(task);
    const prior = history.result(id);
    if (retry && !history.lastObservation(id))
      return blocked(id, 'No retained production observation is available to retry.');
    if (prior?.kind === 'delivered') return prior;
    const incident = history.incidents.get(id);
    const recoveredBy = incident && history.recovery(incident.id);
    if (incident && recoveredBy) return this.incidentResult(task, incident, recoveredBy);
    if (incident) await this.admitIncident(task, incident, signal, observer, retry);
    const read = await this.readProduction(id, signal);
    const hold = 'reason' in read ? read.reason : history.authorityHold(read.release);
    if ('reason' in read)
      return blocked(
        id,
        read.reason,
        incident?.evidence ?? prior?.evidence,
        incident && incidentView(task, incident),
      );
    if (hold)
      return blocked(
        id,
        hold,
        incident?.evidence ?? prior?.evidence,
        incident && incidentView(task, incident),
      );
    return this.verifyObserved(attempt, history, read, incident);
  }

  /** Bind all required checks to this observation's commit before making a delivery claim. */
  private async verifyObserved(
    attempt: Attempt,
    history: ProductionHistory,
    { release, head }: Exclude<ProductionRead, { reason: string }>,
    incident?: IncidentRecord,
  ) {
    const { task, id, signal } = attempt;
    const evidence = retainObservation(task, history, release);
    if (head !== release.commit)
      return blocked(
        id,
        head
          ? 'The production target no longer points at this release commit.'
          : 'The current production target commit is unavailable.',
        evidence,
        incident && incidentView(task, incident),
      );
    const outcome = await this.verifyChecks(task, release, evidence, signal);
    if (outcome.failed.length || incident)
      return this.recover(attempt, release, incident, outcome.failed, outcome.evidence);
    if (outcome.hold) return blocked(id, outcome.hold, outcome.evidence);
    return this.verifyCurrentHead(release, outcome.evidence, history, signal);
  }

  /** Confirm production still names the checked commit before recording delivery and recovery. */
  private async verifyCurrentHead(
    release: ProductionObservation,
    evidence: readonly string[],
    history: ProductionHistory,
    signal: AbortSignal,
  ) {
    const newHead = await this.readHead(signal);
    if (newHead !== release.commit)
      return blocked(
        release.id,
        'The exact production commit could not be reconfirmed after checks.',
        evidence,
      );
    return {
      kind: 'delivered',
      release: release.id,
      commit: release.commit,
      evidence,
      recovered: history.correctedIncidents(release),
    } satisfies ProductionResult;
  }

  /** A mismatched protected branch is a configuration error even with a trusted provider. */
  private assertTarget(task: HostTask) {
    const { remote, target } = this.binding;
    if (
      task.capture.source.remote !== remote ||
      task.capture.project.delivery?.protectedBranch !== target
    )
      throw new Error('The Release binding is outside the admitted protected production target.');
  }

  /** Read the authorization and its corroborating head through the trusted provider. */
  private async readProduction(id: string, signal: AbortSignal): Promise<ProductionRead> {
    const provider = this.binding.provider;
    signal.throwIfAborted();
    try {
      const release = await provider.observe(id, signal);
      if (!release)
        return { reason: 'Maintainer authorization and production evidence are unavailable.' };
      const problem = validateObservation(this.binding, id, release);
      if (problem) return { reason: problem };
      return { release, head: await this.readHead(signal) };
    } catch {
      signal.throwIfAborted();
      return { reason: 'The trusted production observation provider is unavailable.' };
    }
  }

  /** Keep source and live observations distinct until their results reach the release gate. */
  private async verifyChecks(
    task: HostTask,
    release: ProductionObservation,
    evidence: readonly string[],
    signal: AbortSignal,
  ) {
    const live = liveProductionChecks(release);
    const source = await this.sourceChecks(task, release, signal);
    return {
      failed: [...source.failed, ...live.failed],
      evidence: [...evidence, ...source.evidence],
      hold: [source.hold, ...live.missing].filter(Boolean).join(' '),
    };
  }

  /** Run the prior trusted source policy only on its release's exact landed checkout. */
  private async sourceChecks(task: HostTask, release: ProductionObservation, signal: AbortSignal) {
    try {
      const authority = await landedCheckAuthority(task, release.authority, signal, 'production');
      if (authority.project.delivery?.protectedBranch !== release.target)
        return unavailableSource('The cited production policy belongs to a different target.');
      const expected = landedOperations(authority, 'production');
      if (!expected.length)
        return unavailableSource('The captured production source check policy is missing.');
      const checks = await verifyLandedChecks(
        task,
        authority,
        release.commit,
        signal,
        'production',
      );
      return sourceResults(expected, checks, release.commit);
    } catch {
      signal.throwIfAborted();
      return unavailableSource('Required production source check evidence is unavailable.');
    }
  }

  /** Missing readback stays unavailable and cancellation remains observable. */
  private async readHead(signal: AbortSignal) {
    try {
      const head = await this.binding.provider.head(signal);
      signal.throwIfAborted();
      return head;
    } catch {
      signal.throwIfAborted();
    }
  }

  /** Create the stable incident before calling the normal child admission, then reuse it on replay. */
  private async recover(
    { task, signal, observer }: Attempt,
    release: ProductionObservation,
    prior: IncidentRecord | undefined,
    failed: readonly FailedProductionCheck[],
    evidence: readonly string[],
  ) {
    const incident = prior
      ? retainFailures(task, prior, failed, evidence)
      : openIncident(task, release, failed, evidence);
    if (!prior) await this.admitIncident(task, incident, signal, observer, false);
    return this.incidentResult(task, incident, undefined, evidence);
  }

  /** Resume the same incident child before polling production again. */
  private async admitIncident(
    task: HostTask,
    incident: IncidentRecord,
    signal: AbortSignal,
    observer: TaskObserver,
    retry: boolean,
  ) {
    const outcome = task.childOutcome(incident.instruction, incident.scope);
    const retryable =
      outcome?.kind === 'failed' || (outcome?.kind === 'blocked' && observer.answer !== undefined);
    if (
      !outcome ||
      outcome.kind === 'cancelled' ||
      outcome.kind === 'invalid' ||
      (retry && retryable)
    )
      await this.workflow.run(
        {
          directory: this.binding.directory,
          goal: incident.instruction,
          scope: incident.scope,
          priority: incident.priority,
        },
        observer,
        signal,
        task,
      );
  }

  /** Expose the existing task and retained outage facts without issuing new production effects. */
  private incidentResult(
    task: HostTask,
    incident: IncidentRecord,
    recoveredBy?: string,
    evidence: readonly string[] = [],
  ) {
    const description = incident.checks.map(({ id, subject }) => `${id} for ${subject}`).join(', ');
    const reason = recoveredBy
      ? `Production checks failed on this release: ${description}. Recovery was verified by ${recoveredBy}.`
      : `Production checks failed: ${description}. A corrective production release is required.`;
    return blocked(incident.release, reason, [...new Set([...incident.evidence, ...evidence])], {
      ...incidentView(task, incident),
      ...(recoveredBy && { recoveredBy }),
    });
  }
}

function unavailableSource(hold: string) {
  return { failed: [], evidence: [], hold };
}

/** Bind source check observations to the exact detached commit and retain the full logs. */
function sourceResults(
  expected: readonly string[],
  checks: Awaited<ReturnType<typeof verifyLandedChecks>>,
  commit: string,
) {
  const failed = checks
    .filter((check) => checkMatches(check, 'fail'))
    .map(({ command, log }) => ({ id: command, subject: commit, evidence: log }));
  const missing = expected.filter(
    (id) => !checks.some((check) => check.command === id && checkMatches(check)),
  );
  return {
    failed,
    evidence: checks.map(({ log }) => log),
    hold: missing.length
      ? `Required production source checks are unavailable: ${missing.join(', ')}.`
      : undefined,
  };
}

/** Close an interrupted observation only while its journal writer still owns the target. */
function finishInterruptedObservation(task: HostTask, signal: AbortSignal) {
  if (task.signal?.aborted) return;
  task.finish({
    kind: signal.aborted ? 'cancelled' : 'failed',
    reason: signal.aborted
      ? 'Production observation was interrupted.'
      : 'Production observation could not complete.',
    evidence: [],
  });
}

function taskResult(result: ProductionResult): TaskOutcome {
  if (result.kind === 'blocked') return result;
  return {
    kind: 'satisfied',
    summary: 'Production release verified',
    commit: result.commit,
    evidence: result.evidence,
  };
}
