export { graphRevision, validateGraphHistory } from './milestone-graph.js';
import { MilestoneTimers } from './milestone-timing.js';
import { readyMilestones } from './milestone-graph.js';
export { requiredCheckContinuation } from './required-check.js';
import { ProviderRefusal } from '../../execution/src/app-server-harness.js';
import { withTaskConversations } from '../../execution/src/correction-turns.js';
import { roundCount, type RoundCount } from './round-count.js';
import type { Context } from 'cordis';
import { interruptedRun, stopped } from './services.js';
import type {
  GoalRound,
  RoundOutcome,
  TaskInput,
  TaskObserver,
  TaskOutcome,
  TaskSession,
  WorkflowServices,
} from './services.js';
import { TaskRun } from './task-run.js';
import { ArchitectRun } from './architect-run.js';
import { completedChild } from './child-outcome.js';
import { RefinementRun } from './refinement-run.js';
import type { RunObserver } from './observer.js';
import type { ArchitectureDraft } from '../../architecture/src/file-draft.js';
import { textDigest } from '../../foundation/src/index.js';

export type { RoundCount } from './round-count.js';

export type {
  ActivityCheckpoint,
  ActivityOutcome,
  ActivityRepair,
  CompletedGoalOutcome,
  CompletedRefinementRound,
  RefinementProgress,
  GoalRound,
  RoundOutcome,
  Observation,
  TaskEvent,
  TaskInput,
  TaskObserver,
  TaskQuestion,
  TaskOutcome,
  TaskSession,
  WorkflowServices,
} from './services.js';
export type { StandingGoal } from '../../planner/src/inventory.js';
export { ClarificationRequired, StagingRepairRequired, selfLinkedSupplier } from './services.js';
export { localRepairIndex, localRepairTargets } from './activity-repair.js';
export { adoptedActivityPlan } from './adopted-activity-plan.js';

/** Interrupt an admitted Host without settling its receipt or discarding its workspace. */
export class HostedWorkerInterrupted extends Error {}

declare module 'cordis' {
  interface Context {
    workflow: Workflow;
  }
}

/** Advance one admitted workflow and record observations through the task services. */
export class Workflow {
  readonly readyMilestones = readyMilestones;

  /** Use the execution, direction, agent, verification and delivery services supplied by the app. */
  constructor(private readonly services?: WorkflowServices) {}

  /** Admit a goal or reuse its foreground parent's writer for a normal sequential child task. */
  async run(input: TaskInput, observer: TaskObserver, signal: AbortSignal, parent?: TaskSession) {
    const reporting = (await import('./observer.js')).RunObserver.for(observer);
    return this.invoke(
      input,
      reporting,
      signal,
      async (session, writer) => {
        const policy =
          input.planning || input.architecture
            ? undefined
            : session.capture.project.milestoneTiming;
        const submitted = parent ? Date.now() : reporting.submittedAt;
        const trial = policy ? await session.isolatedTrial?.(writer) : undefined;
        const timing = policy
          ? new MilestoneTimers(session, policy, submitted, writer, trial)
          : undefined;
        const work = () =>
          new TaskRun(
            this.services!,
            session,
            reporting,
            timing?.signal ?? writer,
            input,
            timing,
          ).execute();
        return timing ? timing.guard(work) : work();
      },
      parent,
    );
  }

  /** Assess accepted direction, obtain exact guide approval and deliver prerequisites before returning. */
  async update(
    directory: string,
    change: string | ArchitectureDraft | undefined,
    observer: TaskObserver,
    signal: AbortSignal,
    parent?: TaskSession,
    scope = 'architecture:update',
    continuation?: TaskInput['continuation'],
    activity?: string,
  ) {
    const reporting = (await import('./observer.js')).RunObserver.for(observer);
    const draft = typeof change === 'object' ? change : undefined;
    const feedback = typeof change === 'string' ? change : undefined;
    return this.invoke(
      {
        directory,
        ...architectureRequest(scope, draft, feedback, activity),
        continuation,
      },
      reporting,
      signal,
      (session, writer) =>
        new ArchitectRun(this.services!, session, reporting, writer, (child) =>
          this.run(child, reporting, writer, session),
        ).execute(feedback, draft, continuation, activity),
      parent,
    );
  }

  /** Run repeatable Planner, Architect and priority-ordered goal assessments under one writer. */
  async refine(
    directory: string,
    rounds: RoundCount,
    observer: TaskObserver,
    signal: AbortSignal,
  ): Promise<TaskOutcome> {
    const total = roundCount(rounds);
    if (!total) return stopped('invalid', 'Round count must be a positive integer');
    if (signal.aborted) return stopped('cancelled', 'Task cancelled before admission');
    const reporting = (await import('./observer.js')).RunObserver.for(observer);
    if (!this.services)
      return stopped('invalid', 'Task execution services are unavailable in this build');
    const input = { directory, goal: 'Continuous refinement', scope: 'refine' };
    return this.invoke(input, reporting, signal, (session, writer) =>
      new RefinementRun(
        this.services!,
        session,
        reporting,
        writer,
        total,
        (child, parent) => this.run(child, reporting, signal, parent),
        (root, output, cancellation, parent, scope) =>
          this.update(root, undefined, output, cancellation, parent, scope),
      ).execute(),
    );
  }

  /** Share admission, cancellation, evidence, cleanup and terminal recording across foreground phases. */
  private invoke(...args: Parameters<Workflow['invokeScoped']>) {
    return withTaskConversations(() => this.invokeScoped(...args));
  }

  /** Keep execution and terminal reflection inside the same receipt scope. */
  private async invokeScoped(
    input: TaskInput,
    observer: RunObserver,
    signal: AbortSignal,
    execute: (session: TaskSession, signal: AbortSignal) => Promise<TaskOutcome>,
    parent?: TaskSession,
  ): Promise<TaskOutcome> {
    if (!input.goal.trim()) return stopped('invalid', 'A task goal is required');
    if (signal.aborted) return stopped('cancelled', 'Task cancelled before admission');
    if (!this.services)
      return stopped('invalid', 'Task execution services are unavailable in this build');
    let session: TaskSession | undefined;
    let outcome: TaskOutcome;
    let refusal: ProviderRefusal | undefined;
    let active = signal;
    try {
      const admitted = await this.services.execution.admit(input, signal, parent);
      if ('kind' in admitted) return admitted;
      session = admitted;
      if (session.signal) active = AbortSignal.any([signal, session.signal]);
      active.throwIfAborted();
      session.listen?.((event) => observer.event?.(event));
      observer.admittedSession(session);
      outcome = retainedReflectionOutcome(session) ?? (await execute(session, active));
    } catch (error) {
      if (error instanceof ProviderRefusal) refusal = error;
      outcome = interruptedRun(error, active, session?.evidence);
    }
    return this.complete(session, outcome, active, refusal);
  }

  /** Release one admitted session only after its cleanup and terminal observation are recorded. */
  private async complete(
    session: TaskSession | undefined,
    outcome: TaskOutcome,
    signal: AbortSignal,
    refusal?: ProviderRefusal,
  ) {
    try {
      if (session?.signal?.aborted)
        return interruptedRun(session.signal.reason, session.signal, session.evidence);
      if (signal.aborted && signal.reason instanceof HostedWorkerInterrupted)
        return interruptedRun(signal.reason, signal, session?.evidence);
      outcome = this.finalize(session, outcome);
      if (session && 'reason' in outcome) recordInterruption(session, outcome, refusal);
      const concluded = !('reason' in outcome) || outcome.kind === 'invalid';
      if (session && this.services?.reflect && concluded && !signal.aborted && !expired(session)) {
        if (outcome.kind === 'merged' || outcome.kind === 'planned' || outcome.kind === 'satisfied')
          session.record({ reflectionOutcome: outcome });
        await this.services.reflect(session, outcome.kind, signal);
        session.record({ reflectionRecorded: true });
      }
      await session?.documentProgress?.(outcome, signal);
      session?.finish(outcome);
      return outcome;
    } finally {
      session?.close();
    }
  }

  /** Run one admitted task per goal, preserving the round identity when a goal stops. */
  async round(
    directory: string,
    observer: TaskObserver,
    signal: AbortSignal,
  ): Promise<RoundOutcome> {
    const reporting = (await import('./observer.js')).RunObserver.for(observer);
    const round = this.services?.execution.round?.(directory);
    if (!round) throw new Error('Standing goal rounds are unavailable');
    if (!round.receiptScoped) return this.runInventory(round, directory, reporting, signal);
    let result: RoundOutcome | undefined;
    const input = {
      directory,
      goal: `Standing goal round ${round.id}`,
      scope: 'task:inventory',
      standing: true,
    };
    const root = await this.invoke(input, reporting, signal, async (session, writer) => {
      result = await this.runInventory(round, directory, reporting, writer, session);
      return inventoryOutcome(result, session, writer);
    });
    if (!result)
      throw new Error('reason' in root ? root.reason : 'The inventory root was not admitted');
    return result;
  }

  /** Retain each goal under the hosted receipt root and reuse already completed children. */
  private async runInventory(
    round: GoalRound,
    directory: string,
    observer: TaskObserver,
    signal: AbortSignal,
    parent?: TaskSession,
  ): Promise<RoundOutcome> {
    const goals: RoundOutcome['goals'][number][] = [];
    for (const goal of round.goals) {
      if (signal.aborted) break;
      observer.progress({ phase: 'planning', message: `Round ${round.id} · ${goal.id}` });
      const scope = `round:${round.id}:${goal.id}`;
      const input = { directory, goal: goal.body, scope, standing: true, goalRecord: goal.id };
      const retained = parent
        ? completedChild(parent, goal.body, scope, ['merged', 'satisfied'])
        : round.completed?.(goal, scope);
      const outcome = retained ?? (await this.run(input, observer, signal, parent));
      goals.push({ id: goal.id, outcome });
      if (outcome.kind !== 'merged' && outcome.kind !== 'satisfied') break;
    }
    const completed =
      goals.length === round.goals.length &&
      goals.every(({ outcome }) => outcome.kind === 'merged' || outcome.kind === 'satisfied');
    const outcome = { kind: 'round', round: round.id, completed, goals } as const;
    if (completed) {
      await observer.completeRound?.(outcome);
      round.finish();
    }
    return outcome;
  }

  /** Keep the terminal record accurate if the host cannot safely remove its worktree. */
  private finalize(session: TaskSession | undefined, outcome: TaskOutcome): TaskOutcome {
    try {
      session?.cleanup?.();
      return outcome;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return stopped('failed', `Task workspace cleanup failed: ${message}`, outcome.evidence);
    }
  }
}

function expired(session: TaskSession) {
  const boundary = session
    .history?.()
    .findLast(
      (e) => 'milestoneTiming' in e && ['expired', 'trial'].includes(e.milestoneTiming.phase),
    );
  return boundary && 'milestoneTiming' in boundary && boundary.milestoneTiming.phase === 'expired';
}

/** Publish the original stopping cause before terminal reflection can be interrupted. */
function recordInterruption(
  session: TaskSession,
  outcome: Extract<TaskOutcome, { reason: string }>,
  refusal?: ProviderRefusal,
) {
  const history = session.history?.() ?? [];
  const plan = history.findLast((event) => 'plan' in event)?.plan;
  const cursor = history.findLast((event) => 'position' in event)?.position.completed ?? 0;
  const route = {
    failed: 'infrastructure',
    blocked: 'prerequisite',
    cancelled: 'interrupted',
    yielded: 'interrupted',
    invalid: 'admission',
  } as const;
  session.record({
    taskInterruption: {
      ...outcome,
      ...(refusal && outcome.kind === 'failed' && outcome.reason === refusal.message
        ? {
            route: 'provider-refusal' as const,
            provider: { turn: refusal.turn, activation: refusal.activation },
          }
        : { route: route[outcome.kind] }),
      assignment: plan?.milestones[cursor]?.id,
    },
  });
}

/** Recover a concluded task if its worker departed before Reflection was recorded. */
function retainedReflectionOutcome(session: TaskSession) {
  const record = session
    .history?.()
    .findLast((event) => 'reflectionOutcome' in event || 'reflectionRecorded' in event);
  if (record && 'reflectionOutcome' in record) return record.reflectionOutcome;
}

function inventoryOutcome(
  round: RoundOutcome,
  session: TaskSession,
  signal: AbortSignal,
): TaskOutcome {
  if (signal.aborted) return stopped('cancelled', 'Goal inventory was cancelled');
  if (!round.completed) return round.goals.at(-1)!.outcome;
  return {
    kind: 'satisfied',
    commit: session.capture.source.revision,
    summary: 'Standing goal round completed',
    evidence: [],
  };
}

/** Mount the same Workflow service for the CLI and other adapters. */
export function workflowPlugin(services?: WorkflowServices) {
  return (context: Context) => {
    context.provide('workflow', new Workflow(services));
  };
}

function architectureGoal(draft?: ArchitectureDraft, feedback?: string) {
  if (!draft) return feedback ?? 'Assess architecture alignment';
  return 'family' in draft
    ? 'Edit architecture file ' + draft.id
    : 'Update project documentation directories';
}

function architectureRequest(
  scope: string,
  draft?: ArchitectureDraft,
  feedback?: string,
  activity?: string,
) {
  const suffix = draft
    ? ':' + textDigest(JSON.stringify(draft))
    : activity
      ? ':activity:' + activity
      : '';
  return { architecture: true, goal: architectureGoal(draft, feedback), scope: scope + suffix };
}
