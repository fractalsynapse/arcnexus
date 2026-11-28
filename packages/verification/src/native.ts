import type { Agent } from '../../agent/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import {
  activityVerificationIDs,
  checkMatches,
  hostTask,
  type HostTask,
} from '../../execution/src/index.js';
import { assess } from '../../reviewer/src/index.js';
import type { TaskSession } from '../../workflow/src/index.js';
import type { Candidate, Verdict } from './index.js';
import { verificationIdentity } from './identity.js';

/** Run the captured acceptance checklist before an independent review. */
export async function verify(
  agent: Agent,
  session: TaskSession,
  plan: Plan,
  candidate: Candidate,
  signal: AbortSignal,
): Promise<Verdict> {
  const task = hostTask(session);
  const { checks, blockedActivity } = await runChecks(task, signal);
  const failure = requiredCheckFailure(checks);
  const assessed = {
    ...candidate,
    verification: verificationIdentity(session, plan, candidate, checks),
  };
  task.note({ verification: { identity: assessed.verification, checks } });
  if (blockedActivity)
    return {
      kind: 'blocked',
      reason: `Required Reviewer check ${blockedActivity.id} did not pass`,
      evidence: [blockedActivity.log],
    };
  if (failure && checks.some(({ status }) => typeof status !== 'number')) return failure;
  const verdict = await assess(agent, session, plan, assessed, checks, signal);
  return verdict.kind === 'accepted' && failure ? failure : verdict;
}

type VerifiedCheck = Awaited<ReturnType<HostTask['check']>>;

/** Combine captured project acceptance and the independent activity in one checklist. */
async function runChecks(task: HostTask, signal: AbortSignal) {
  const { project } = task.capture;
  const scope = {
    owner: project.verifier.component,
    activity: project.verifier.activity,
    expected: 'pass' as const,
  };
  const requests = [
    ...(project.checks?.acceptance ?? []).map((id) => ({ id, scope: undefined })),
    ...activityVerificationIDs(task.capture, scope).map((id) => ({ id, scope })),
  ];
  const checks: VerifiedCheck[] = [];
  for (const request of requests) {
    const result = await task.check(request.id, signal, request.scope);
    checks.push(result);
    if (request.scope && !checkMatches(result)) return { checks, blockedActivity: result };
    if (result.status === null || result.status === 'not-applicable') break;
  }
  return { checks };
}

/** Keep unavailable, skipped, failed and invalid-scope evidence from authorizing acceptance. */
function requiredCheckFailure(checks: readonly VerifiedCheck[]): Verdict | undefined {
  const unavailable = checks.find(({ status }) => status === null || status === 'not-applicable');
  if (unavailable)
    return {
      kind: 'blocked',
      reason: `Required check ${unavailable.id} is unavailable`,
      evidence: [unavailable.log],
    };
  const failed = checks.filter((result) => !checkMatches(result));
  if (failed.length)
    return {
      kind: 'blocked',
      reason: 'Required candidate checks failed',
      evidence: failed.map(({ log }) => log),
    };
}
