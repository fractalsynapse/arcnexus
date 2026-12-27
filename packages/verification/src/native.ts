import type { Agent } from '../../agent/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import {
  activityVerificationIDs,
  candidateChecks,
  orderedChecks,
  candidateAuthority,
  checkFailureSignature,
  checkMatches,
  hostTask,
  type HostTask,
} from '../../execution/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { conveneCouncil } from './council.js';
import type { TaskSession } from '../../workflow/src/index.js';
import type { Candidate, VerificationIdentity, VerificationResult } from './index.js';
import { verificationIdentity } from './identity.js';

type VerifiedCheck = Awaited<ReturnType<HostTask['check']>>;

/** Join the captured acceptance checklist and the independent council for one immutable tree. */
export async function verify(
  agent: Agent,
  session: TaskSession,
  plan: Plan,
  candidate: Candidate,
  signal: AbortSignal,
): Promise<VerificationResult> {
  const task = hostTask(session);
  const members = task.capture.project.council;
  task.note({ councilStarted: { members, candidate: candidate.digest } });
  const checks = runChecks(task, signal, candidate.digest).then((results) => {
    signal.throwIfAborted();
    const verification = verificationIdentity(session, plan, candidate, results);
    task.note({ verification: { identity: verification, checks: results } });
    return {
      checks: results,
      verification,
      failure: requiredCheckFailure(task, verification, results),
    };
  });
  const verdict = await conveneCouncil(
    { agent, task, plan, candidate, signal },
    verificationChecks(task, candidate.digest),
    checks,
  );
  task.note({ councilDecision: { members, verdict } });
  return verdict;
}

/** Combine captured project acceptance and the independent activity in one checklist. */
export function verificationChecks(task: HostTask, tree: string) {
  const { project } = task.capture;
  return [
    ...candidateChecks(task, tree).map((id) => ({ id, scope: undefined })),
    ...project.council.flatMap(({ component: owner, activity }) => {
      const scope = { owner, activity, expected: 'pass' as const };
      return activityVerificationIDs(task.capture, scope).map((id) => ({ id, scope }));
    }),
  ];
}

/** Execute exactly the checklist that Delivery will compare against the verdict. */
async function runChecks(task: HostTask, signal: AbortSignal, tree: string) {
  const requests = verificationChecks(task, tree);
  return orderedChecks(
    candidateAuthority(task),
    requests,
    async (request) => {
      const result = await task.check(request.id, signal, request.scope);
      signal.throwIfAborted();
      return result;
    },
    (result, request) => unavailable(result) || Boolean(request.scope && !checkMatches(result)),
  );
}

/** Route actual command failures separately from missing or invalid evidence. */
function requiredCheckFailure(
  task: HostTask,
  { tree, base, capture }: VerificationIdentity,
  checks: readonly VerifiedCheck[],
): VerificationResult | undefined {
  const failed = checks.filter((result) => !checkMatches(result));
  if (!failed.length) return;
  const evidence = failed.map(({ log }) => log);
  const missing = failed.find(unavailable);
  if (missing) {
    const detail = missing.diagnostic ?? missing.reason ?? String(missing.status);
    return {
      kind: 'blocked',
      reason: `Required check ${missing.id} is unavailable: ${detail}`,
      evidence,
      ...(missing.providerFailure && { providerFailure: missing.providerFailure }),
    };
  }
  return {
    kind: 'check-failed',
    reason: failed.map(({ id, status }) => `Required check ${id} exited ${status}`).join('\n'),
    evidence,
    checks: failed,
    identity: textDigest(
      JSON.stringify([tree, base, capture, failed.map((check) => failureInputs(task, check))]),
    ),
  };
}

/** Identify a repeated failure without transient log paths, timing or new repair milestones. */
function failureInputs(
  task: HostTask,
  { id, command, args, status, selection, log }: VerifiedCheck,
) {
  return { id, command, args, status, selection, diagnostic: checkFailureSignature(log, task) };
}

/** A prerequisite failure or invalid scope provides no required command evidence. */
function unavailable(result: VerifiedCheck) {
  return typeof result.status !== 'number' || Boolean(result.prerequisite || result.diagnostic);
}
