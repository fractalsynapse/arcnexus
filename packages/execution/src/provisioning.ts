import {
  InvalidDisposition,
  committedObservation,
  confirmEvidence,
  evidenceOnly,
  type RecordEntry,
} from './evidence-only.js';
import { ContributionWorkspace } from './milestone-workspace.js';
import { authorizedTrial } from './isolated-attempt.js';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { retainedCapture } from './isolated-attempt.js';
import type { HostTask } from './index.js';
import type { ActivityCheckpoint, TaskEvent, TaskOutcome } from '../../workflow/src/index.js';
import { executesStep, type Milestone } from '../../direction/src/index.js';
import { investigation } from './diagnostic-check.js';
import type { ObligationFact } from './obligation.js';
import { Clarifications, type Clarification } from './clarifications.js';
import { probeTestStack } from './test-stack.js';
import { predecessorBinding, type StackObservation } from './test-stack-protocol.js';

type Binding = NonNullable<StackObservation['predecessor']>;
type Event = RecordEntry & {
  developmentServices?: StackObservation;
  contributionConfirmed?: string;
  contributionBranch?: string;
  dependencyApplied?: string;
  capabilityResolution?: Resolution;
};

function authorizedChecks(task: HostTask, owner: string, activity: string, predecessor?: Binding) {
  if (!predecessor || predecessor.revision !== task.config.capture.source.revision) return [];
  const { shell } = task.capture.inspectVerification(owner, activity).grants;
  return [...shell.verification, ...(shell.optionalChecks ?? [])]
    .filter((command) => shell.checkServices?.[command] === predecessor.service)
    .map((command) => ({ command, predecessor }));
}

/** Show only the caller's own provisioned checks, separate from requests for another owner. */
export function provisioning(task: HostTask, node: Milestone, activity: string) {
  const events = task.observations<Event>();
  const ready = events.findLast(
    (e) => e.contributionNode === node.id && e.developmentServices,
  )?.developmentServices;
  const checks =
    ready?.status === 0 ? authorizedChecks(task, node.owner, activity, ready.predecessor) : [];
  const resolution = events.findLast(
    (e) => e.capabilityResolution?.activation.milestone === node.id,
  )?.capabilityResolution;
  if (
    resolution?.activation.step === activity &&
    !checks.some((check) => isDeepStrictEqual(check, resolution.check))
  )
    throw Error('The provisioned input changed before activation');
  const observation = operatorEvidence(events, node, activity);
  if (observation?.evidenceOnly) return { checks, observation, scope: readOnlyScope };
  if (!checks.length) return observation && { observation };

  return {
    checks,
    observation,
    resolution: resolution?.activation.step === activity ? resolution.evidence : undefined,
    scope:
      'Read-only predecessor mounted only in the named check service. Shell visibility is not required. Use that exact command. Provisioning supplies no verdict. Demonstrate every regression and passing check. Delegate only new owned work.',
  };
}

const checkpoint = z.strictObject({
  receipt: z.string(),
  execution: z.string(),
  authority: z.string(),
  branch: z.string(),
  head: z.string(),
  activation: z.unknown(),
  ordinal: z.int().positive(),
  trialStartedAt: z.int().positive().optional(),
});
const trialCheckpoint = checkpoint.extend({ trialStartedAt: z.int().positive() });
const decision = z.discriminatedUnion('action', [
  checkpoint.extend({
    action: z.literal('resolveCapability'),
    check: z.strictObject({ command: z.string(), predecessor: z.lazy(() => predecessorBinding) }),
  }),
  trialCheckpoint.extend({
    action: z.literal('resumeEscalation'),
    startNewAttempt: z.literal(true).optional(),
    evidenceOnly: z.lazy(() => evidenceOnly).optional(),
    observations: z.string().trim().min(1),
  }),
  trialCheckpoint.extend({
    action: z.literal('resumeInvestigation'),
    log: z.string().min(1),
  }),
]);
type Disposition = z.output<typeof decision> & { activation: ActivityCheckpoint; evidence: string };
type Resolution = Extract<Disposition, { action: 'resolveCapability' }>;

/** Interpret only an authenticated answer to the retained Director gate, never a model prediction. */
export async function operatorDisposition(task: HostTask, signal: AbortSignal, trial = false) {
  const events = task.history();
  const last = events.findLast((e) => 'activation' in e)?.activation;
  if (!last || !task.journal.stagingReceipt) return;
  if (last.outcome.kind !== 'supplier' && !(trial && last.outcome.kind === 'escalation')) return;
  const director = task.capture.project.director;
  if (!director) return;
  const pending = events.slice(events.findLastIndex((e) => 'activation' in e) + 1);
  if (pending.some((e) => 'plan' in e || 'position' in e)) return;
  const latest = pending.findLast((e) => 'clarification' in e);
  if (
    !latest ||
    latest.clarification.review ||
    latest.actor.component !== director.component ||
    latest.actor.activity !== director.activity
  )
    return;
  if (latest.clarification.answer === undefined)
    await new Clarifications(task, director, signal).resumeQuestion();
  const gate = task.history().findLast((e) => 'clarification' in e)?.clarification;
  if (!gate?.answer || !gate.evidence || gate.scope !== latest.clarification.scope) return;
  const proof = disposition(gate.answer, last);
  if (
    !proof ||
    (proof.action === 'resumeEscalation' && answered(pending, last, proof.ordinal, gate.evidence))
  )
    return;
  return verifiedDecision(task, proof, last, gate.evidence);
}

/** Recognize admission even when a resumed edit advanced the head before interruption. */
function answered(
  pending: readonly TaskEvent[],
  last: ActivityCheckpoint,
  ordinal: number,
  evidence: string,
) {
  return pending.some((event) => {
    const clock = 'milestoneTiming' in event && event.milestoneTiming;
    const answer =
      'recoveredAnswer' in event && event.recoveredAnswer.evidence === evidence
        ? event.recoveredAnswer
        : clock &&
          clock.phase === 'trial' &&
          clock.node === last.milestone &&
          clock.evidence === evidence &&
          clock.answer;
    return !!answer && answer.ordinal === ordinal && isDeepStrictEqual(answer.activation, last);
  });
}

function disposition(answer: string, last: ActivityCheckpoint) {
  let raw: unknown;
  try {
    raw = JSON.parse(answer);
  } catch {
    if (last.outcome.kind === 'escalation' && answer.trimStart().startsWith('{'))
      throw new InvalidDisposition('Malformed escalation disposition');
    return;
  }
  if (
    last.outcome.kind !== 'escalation' &&
    (!raw || typeof raw !== 'object' || !('action' in raw) || raw.action !== 'resolveCapability')
  )
    return;
  const proof = decision.parse(raw);
  if (
    !isDeepStrictEqual(last, proof.activation) ||
    (proof.action === 'resolveCapability'
      ? last.outcome.kind !== 'supplier'
      : last.outcome.kind !== 'escalation')
  )
    throw new InvalidDisposition('Wrong provisioning request');
  return proof;
}

/** A fresh answer binds the original clean checkout under the current writer claim. */
function matchesCheckpoint(
  task: HostTask,
  events: readonly Event[],
  activation: ActivityCheckpoint,
  proof: z.output<typeof decision>,
) {
  const confirmed = (e: Event) =>
    e.contributionNode === activation.milestone && e.contributionConfirmed;
  if (proof.action !== 'resumeEscalation') {
    const saved = events.findLast(confirmed);
    return saved?.contributionConfirmed === proof.head && saved.contributionBranch === proof.branch;
  }
  const saved = events.findLast(
    (e) => e.contributionBranch === proof.branch && (e.dependencyApplied || confirmed(e)),
  );
  const binding = events.findLast(
    (e) => e.contributionWorkspace?.id === activation.milestone,
  )?.contributionWorkspace;
  if (
    binding?.owner !== activation.owner ||
    binding.branch !== proof.branch ||
    (saved?.dependencyApplied ?? saved?.contributionConfirmed ?? binding.base) !== proof.head
  )
    return false;
  const space = new ContributionWorkspace(task, binding);
  space.attach(proof.head, true);
  return space.verifiedHead(true) === proof.head;
}

/** Identify the precise stopped request, including reissues with identical prose. */
function verifiedDecision(
  task: HostTask,
  proof: z.output<typeof decision>,
  activation: ActivityCheckpoint,
  evidence: string,
): Disposition {
  const history = task.observations<Event>();
  const count = history.filter((e) => e.activation).length;
  if (proof.ordinal !== count) throw new InvalidDisposition('Wrong provisioning ordinal');
  if (
    proof.receipt !== task.journal.stagingReceipt ||
    proof.execution !== task.taskID ||
    !task.evidence.includes(evidence) ||
    (proof.action !== 'resumeEscalation' && !matchesCheckpoint(task, history, activation, proof))
  )
    throw new InvalidDisposition('Stale provisioning disposition');
  return { ...proof, activation, evidence };
}

/** A capability acknowledgement never completes work, reorders the plan or passes a check. */
export async function resolveProvisioning(
  task: HostTask,
  activation: ActivityCheckpoint,
  signal: AbortSignal,
) {
  const proof = await operatorDisposition(task, signal);
  if (proof?.action !== 'resolveCapability' || !isDeepStrictEqual(activation, proof.activation))
    return false;
  const { owner, step } = activation;
  const probe = await probeTestStack(task.config.testStackSocket, signal);
  if (
    task.capture.source.revision !== proof.authority ||
    !authorizedChecks(task, owner, step, probe.predecessor).some((check) =>
      isDeepStrictEqual(check, proof.check),
    )
  )
    throw Error('Unverified provisioning disposition');
  const prior = task
    .observations<Event>()
    .findLast((e) => e.capabilityResolution?.ordinal === proof.ordinal);
  if (!prior) task.note({ capabilityResolution: proof, contributionNode: activation.milestone });
  else if (!isDeepStrictEqual(prior.capabilityResolution, proof))
    throw Error('Provisioning disposition changed');
  return true;
}

/** A stopped probe can return to its caller, never certify an assertion or erase a formal failure. */
function stoppedInvestigation(
  task: HostTask,
  proof: Extract<Disposition, { action: 'resumeInvestigation' }>,
) {
  const { activation, ordinal, log } = proof;
  const { owner, step: activity, milestone } = activation;
  const fact = task.observations<ObligationFact>().findLast((e) => e.check?.log === log);
  const capture = retainedCapture(task);
  if (
    fact?.obligation?.assignment !== milestone ||
    fact.scope?.owner !== owner ||
    fact.scope.activity !== activity ||
    !fact.check?.status ||
    !investigation(fact, capture) ||
    task.pendingCheck({ owner, activity }, undefined, capture)
  )
    throw Error('Unverified investigative check disposition');
  return { activation, ordinal, log };
}

/** A separate timed experiment requires an operator answer on an isolated, stopped receipt. */
export async function isolatedTrial(task: HostTask, signal: AbortSignal) {
  if (!task.config.localExploration || task.parent) return;
  if (task.config.localExploration.isolatedAttempt)
    return authorizedTrial(task, task.config.localExploration.isolatedAttempt);
  try {
    return await stoppedTrial(task, signal);
  } catch (error) {
    if (error instanceof InvalidDisposition || error instanceof z.ZodError)
      reopenDisposition(task, error);
    throw error;
  }
}

/** Retain the rejected answer and reopen only its own unconsumed Director question. */
function reopenDisposition(task: HostTask, error: Error) {
  const previous = task.history().findLast((e) => 'clarification' in e);
  if (!previous?.clarification.answer || previous.clarification.review) return;
  const { answer, evidence, ...clarification } = previous.clarification;
  task.note({
    actor: previous.actor,
    clarification,
    rejectedDisposition: { evidence, diagnostic: error.message },
  });
}

async function stoppedTrial(task: HostTask, signal: AbortSignal) {
  const decision = await operatorDisposition(task, signal, true);
  if (!decision?.trialStartedAt) return;
  const { trialStartedAt: startedAt, evidence, activation } = decision;
  const history = task.observations<{ outcome?: TaskOutcome; clarification?: Clarification }>();
  const held = history.findLast((e) => e.outcome && e.outcome.kind !== 'failed')?.outcome;
  const gate = history.findLast((e) => e.clarification)?.clarification;
  if (held?.kind !== 'blocked' || held.reason !== gate?.question) return;
  const trial = { node: activation.milestone, startedAt, evidence };
  if (decision.action === 'resolveCapability') return trial;
  const node = validateCaller(task, decision);
  if (decision.action === 'resumeEscalation')
    return {
      ...trial,
      answer: { activation, ordinal: decision.ordinal },
      prepareAnswer: prepareAnswer(task, node, decision),
      rejectAnswer: (error: Error) => reopenDisposition(task, error),
    };
  return { ...trial, probe: stoppedInvestigation(task, decision) };
}

/** A stopped escalation can restart only at its original, still pending activity. */
function validateCaller(task: HostTask, proof: Exclude<Disposition, Resolution>) {
  const { owner, step, milestone, index } = proof.activation;
  const events = task.history();
  const cursor = events.findLast((e) => 'position' in e)?.position;
  const node = events
    .findLast((e) => 'plan' in e)
    ?.plan?.milestones.find((n) => n.id === milestone);
  if (
    proof.authority !== retainedCapture(task).source.revision ||
    node?.owner !== owner ||
    node.steps[index]?.activity !== step ||
    node.steps.findIndex(
      (item, i) => i >= (cursor?.activities[milestone] ?? 0) && executesStep(node, item),
    ) !== index ||
    cursor?.accepted?.includes(milestone) ||
    proof.trialStartedAt > Date.now()
  )
    throw new InvalidDisposition('Stale escalation trial');
  return node;
}

type Escalation = Extract<Disposition, { action: 'resumeEscalation' }>;

/** A timestamp alone never authorizes a new budget. Preserve previously committed attempts. */
function requireAttempt(task: HostTask, decision: Escalation) {
  const {
    activation: { milestone },
    evidence,
  } = decision;
  if (
    !decision.startNewAttempt &&
    !task
      .history()
      .some(
        (e) =>
          'milestoneTiming' in e &&
          e.milestoneTiming.phase === 'trial' &&
          e.milestoneTiming.node === milestone &&
          e.milestoneTiming.evidence === evidence &&
          e.milestoneTiming.startedAt === decision.trialStartedAt,
      )
  )
    throw new InvalidDisposition('Explicit authorization required for a separate isolated attempt');
}

/** Retain the operator's exact observation once, even after interrupted recovery. */
function prepareAnswer(task: HostTask, node: Milestone, decision: Escalation) {
  const { evidence, authority, head, observations, activation } = decision;
  const { milestone, owner, step } = activation;
  requireAttempt(task, decision);
  const operatorObservation = {
    milestone,
    owner,
    step,
    evidence,
    observations,
    authority,
    head,
    ...(decision.evidenceOnly && { evidenceOnly: decision.evidenceOnly }),
  };
  confirmEvidence(task, node, decision.branch, operatorObservation);
  const prior = task
    .observations<Event>()
    .findLast((e) => e.operatorObservation?.evidence === evidence);
  if (prior && !isDeepStrictEqual(prior.operatorObservation, operatorObservation))
    throw new InvalidDisposition('Escalation answer changed');
  return () => {
    if (!matchesCheckpoint(task, task.observations<Event>(), decision.activation, decision)) {
      const error = new InvalidDisposition('Stale provisioning disposition');
      reopenDisposition(task, error);
      throw error;
    }
    if (!prior) task.note({ operatorObservation, contributionNode: milestone });
  };
}

const readOnlyScope =
  'Evidence only. The approved checkpoint is read-only. Evaluate the retained evidence against each criterion. No prediction is required for unchanged behavior. Complete every activity and all formal checks. Escalate any gap.';

function operatorEvidence(events: readonly Event[], node: Milestone, activity: string) {
  const answer = committedObservation(events, node.id);
  if (answer?.owner === node.owner && (answer.step === activity || answer.evidenceOnly))
    return answer;
}
