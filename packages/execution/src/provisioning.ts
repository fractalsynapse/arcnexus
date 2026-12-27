import { authorizedTrial } from './isolated-attempt.js';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { Architecture } from '../../architecture/src/index.js';
import type { HostTask } from './index.js';
import type { ActivityCheckpoint, TaskOutcome } from '../../workflow/src/index.js';
import type { Milestone } from '../../direction/src/index.js';
import { investigation } from './diagnostic-check.js';
import type { ObligationFact } from './obligation.js';
import { Clarifications, type Clarification } from './clarifications.js';
import { probeTestStack } from './test-stack.js';
import { predecessorBinding, type StackObservation } from './test-stack-protocol.js';

type Binding = NonNullable<StackObservation['predecessor']>;
type Event = {
  contributionNode?: string;
  developmentServices?: StackObservation;
  contributionConfirmed?: string;
  contributionBranch?: string;
  activation?: ActivityCheckpoint;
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
  if (!checks.length) return;
  return {
    checks,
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
const decision = z.discriminatedUnion('action', [
  checkpoint.extend({
    action: z.literal('resolveCapability'),
    check: z.strictObject({ command: z.string(), predecessor: z.lazy(() => predecessorBinding) }),
  }),
  checkpoint.extend({
    action: z.literal('resumeInvestigation'),
    log: z.string().min(1),
    trialStartedAt: z.int().positive(),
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
  if (!proof) return;
  return verifiedDecision(task, proof, last, gate.evidence);
}

function disposition(answer: string, last: ActivityCheckpoint) {
  let raw: unknown;
  try {
    raw = JSON.parse(answer);
  } catch {
    return;
  }
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('action' in raw) ||
    (raw.action !== 'resolveCapability' && raw.action !== 'resumeInvestigation')
  )
    return;
  const proof = decision.parse(raw);
  if (
    !isDeepStrictEqual(last, proof.activation) ||
    (proof.action === 'resolveCapability'
      ? last.outcome.kind !== 'supplier'
      : last.outcome.kind !== 'escalation')
  )
    throw Error('Wrong provisioning request');
  return proof;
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
  if (proof.ordinal !== count) throw Error('Wrong provisioning ordinal');
  const saved = history.findLast(
    (e) => e.contributionNode === activation.milestone && e.contributionConfirmed,
  );
  if (
    !saved ||
    saved.contributionConfirmed !== proof.head ||
    saved.contributionBranch !== proof.branch ||
    proof.receipt !== task.journal.stagingReceipt ||
    proof.execution !== task.taskID ||
    !task.evidence.includes(evidence)
  )
    throw Error('Stale provisioning disposition');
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

function retainedProbe(task: HostTask, log: string) {
  // The trial clock precedes workspace preparation. Inspect the last committed adoption
  // without installing its grants or allowing a caller to select the revision.
  const observations = task.observations<
    ObligationFact & { architectureAdoption?: { revision: string } }
  >();
  const fact = observations.findLast((e) => e.check?.log === log);
  const revision = observations.findLast((e) => e.architectureAdoption)?.architectureAdoption
    ?.revision;
  const capture =
    revision && revision !== task.capture.source.revision
      ? new Architecture().capture(task.config.capture.source.root, revision)
      : task.capture;
  return { fact, capture };
}

/** A stopped probe can return to its caller, never certify an assertion or erase a formal failure. */
function stoppedInvestigation(
  task: HostTask,
  proof: Extract<Disposition, { action: 'resumeInvestigation' }>,
) {
  const { activation, ordinal, log } = proof;
  const { owner, step: activity, milestone, index } = activation;
  const events = task.history();
  const cursor = events.findLast((e) => 'position' in e)?.position;
  const plan = events.findLast((e) => 'plan' in e)?.plan;
  const node = plan?.milestones.find((n) => n.id === milestone);
  const { fact, capture } = retainedProbe(task, log);
  if (
    proof.authority !== capture.source.revision ||
    node?.owner !== owner ||
    node.steps[index]?.activity !== activity ||
    cursor?.activities[milestone] !== index ||
    cursor.accepted?.includes(milestone) ||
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
  const decision = await operatorDisposition(task, signal, true);
  if (!decision?.trialStartedAt) return;
  const { trialStartedAt: startedAt, evidence, activation } = decision;
  const history = task.observations<{ outcome?: TaskOutcome; clarification?: Clarification }>();
  const held = history.findLast((e) => e.outcome)?.outcome;
  const gate = history.findLast((e) => e.clarification)?.clarification;
  if (held?.kind !== 'blocked' || held.reason !== gate?.question) return;
  const trial = { node: activation.milestone, startedAt, evidence };
  if (decision.action !== 'resumeInvestigation') return trial;
  return { ...trial, probe: stoppedInvestigation(task, decision) };
}
