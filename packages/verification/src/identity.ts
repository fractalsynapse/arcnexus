import { requiredCheckResult } from '../../coordination/src/index.js';
import { isDeepStrictEqual } from 'node:util';

import { textDigest } from '../../foundation/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import {
  runStage,
  runActivityChecks,
  hostTask,
  retainedCommand,
  privateInput,
  completeInputs,
  type CommandObservation,
} from '../../execution/src/index.js';
import type { TaskSession } from '../../workflow/src/index.js';
import type { Candidate, VerificationIdentity } from './index.js';

/** Identify the work, authority, complete promise and actual observations assessed together. */
export function verificationIdentity(
  session: TaskSession,
  plan: Plan,
  candidate: Candidate,
  checks: unknown,
): VerificationIdentity {
  const task = hostTask(session);
  return {
    tree: candidate.digest,
    base: task.config.capture.source.revision,
    capture: task.capture.source.revision,
    acceptance: textDigest(JSON.stringify({ goal: task.goal, plan })),
    inputs: textDigest(JSON.stringify({ ownerEvidence: candidate.ownerEvidenceDigest, checks })),
  };
}

/** Accept only the latest matching Host observation with a complete, unchanged evidence file. */
export function applicableCommand(
  required: Pick<CommandObservation, 'command' | 'cwd' | 'inputs' | 'expected' | 'stack'>,
  events: readonly CommandObservation[],
  verdict?: AssertionReview,
) {
  const latest = latestCommand(required, events);
  if (latest && matchesOutcome(latest, verdict)) return latest;
}

/** Match the execution inputs independently of the caller's requested outcome. */
export function sameCommandInputs(
  event: CommandObservation,
  required: Parameters<typeof applicableCommand>[0],
) {
  return (
    !event.diagnosticOnly &&
    event.command === required.command &&
    event.cwd === required.cwd &&
    isDeepStrictEqual(event.inputs, required.inputs)
  );
}

/** Replay even a failed command to its caller without turning it into passing evidence. */
export function latestCommand(
  required: Parameters<typeof applicableCommand>[0],
  events: readonly CommandObservation[],
): CommandObservation | undefined {
  if (('diagnosticOnly' in required && required.diagnosticOnly) || !completeInputs(required.inputs))
    return;
  const latest = events.findLast((event) => sameCommandInputs(event, required));
  if (
    !latest ||
    latest.notApplicable ||
    latest.diagnostic ||
    !isDeepStrictEqual(required.expected, latest.expected)
  )
    return;
  if (!isDeepStrictEqual(latest.stack, required.stack) || latest.status === null) return;
  try {
    if (confirmedContribution(latest) && retainedCommand(latest)) return latest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Independent assessment of all failures in one immutable log, supplied by the Host. */
interface AssertionReview {
  log: string;
  digest: string;
  failures: readonly string[];
}

function matchesOutcome(event: CommandObservation, verdict?: AssertionReview) {
  const { expected, status, log, digest } = event;
  if (expected === undefined) return status === 0;
  return (
    expected?.intent?.trim() &&
    expected.assertion?.trim() &&
    status !== null &&
    status > 0 &&
    status === expected.status &&
    verdict?.log === log &&
    verdict.digest === digest &&
    isDeepStrictEqual(verdict.failures, [expected.assertion])
  );
}

/** A partial stage or a waived check never establishes assembled acceptance. */
export async function verifyStage(...args: Parameters<typeof runStage>) {
  const [authority, stage] = args;
  const required = authority.inspectChecks(stage).shell.verification;
  const checks = await runStage(...args);
  return { accepted: required.length > 0 && passed(required, checks), checks };
}

/** Resolve exact obligations independently and consult only trusted, applicable observations. */
export async function verifyActivityCommands(
  authority: Parameters<typeof runActivityChecks>[0],
  selection: Parameters<typeof runActivityChecks>[1],
  runtime: Parameters<typeof runActivityChecks>[2],
  history: readonly CommandObservation[],
) {
  const required = authority.inspectVerification(selection.component, selection.activity).grants
    .shell.verification;
  const checks = await runActivityChecks(authority, selection, runtime, (request) =>
    applicableCommand(request, history),
  );
  const accepted = passed(required, checks);
  await runtime.validate();
  runtime.signal.throwIfAborted();
  return { accepted, checks };
}

function passed(required: readonly string[], checks: CommandObservation[]) {
  return (
    checks.length === required.length &&
    checks.every(
      (event, index) =>
        event.command === required[index] &&
        event.expected === undefined &&
        applicableCommand(event, checks) === event,
    )
  );
}

/** A process exit alone cannot establish an isolated check after release or loss. */
export function confirmedContribution(event: CommandObservation) {
  const { inputs, contribution, status, command, log, digest } = event;
  const required = inputs.postgresql;
  if (required === undefined) return contribution === undefined;
  const saved = requiredCheckResult.safeParse(contribution);
  if (!saved.success || status === null) return false;
  const { assignment, outcome, artifacts } = saved.data;
  return (
    isDeepStrictEqual(assignment, required) &&
    assignment.check.command === command &&
    assignment.check.input === privateInput(inputs) &&
    assignment.candidate === inputs.source &&
    assignment.authority === inputs.authority &&
    assignment.runtime === inputs.runtime &&
    outcome.kind === (status === 0 ? 'passed' : 'failed') &&
    outcome.exit === status &&
    isDeepStrictEqual(artifacts, [log]) &&
    isDeepStrictEqual(outcome.evidence, [digest])
  );
}
