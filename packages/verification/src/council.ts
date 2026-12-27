import type { Agent } from '../../agent/src/index.js';
import type { Capture } from '../../architecture/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import type { HostTask } from '../../execution/src/index.js';
import { assess, ResultsRequested } from '../../reviewer/src/index.js';
import { verificationIdentity } from './identity.js';
import type { Candidate, VerificationIdentity, VerificationResult, Verdict } from './index.js';

type Member = Capture['project']['council'][number];
interface Session {
  agent: Agent;
  task: HostTask;
  plan: Plan;
  candidate: Candidate;
  signal: AbortSignal;
}
interface Results {
  checks: unknown;
  verification: VerificationIdentity;
  failure?: VerificationResult;
}

/** Preserve original opinions even when a sibling rejects or a deterministic check fails. */
export async function conveneCouncil(
  session: Session,
  requests: unknown,
  completion: Promise<Results>,
): Promise<VerificationResult> {
  const members = session.task.capture.project.council;
  if (!members?.length) throw Error('Missing independent review council');
  const results = await Promise.allSettled([
    completion,
    ...members.map((member) => opinion(session, member, requests, completion)),
  ] as const);
  session.signal.throwIfAborted();
  const [checks, ...votes] = results;
  if (checks.status === 'rejected') throw checks.reason;
  if (checks.value.failure) {
    const failure = checks.value.failure;
    const findings = votes.flatMap((v) =>
      v.status === 'fulfilled' && v.value?.kind === 'rejected' ? v.value.findings : [],
    );
    return failure.kind === 'check-failed' && findings.length ? { ...failure, findings } : failure;
  }
  const verdicts = votes.map((vote) => {
    if (vote.status === 'rejected') throw vote.reason;
    if (!vote.value) throw Error('Missing independent assessment');
    return vote.value;
  });
  return join(verdicts, checks.value.verification);
}

/** A request for results resumes only that member and retains the actual check identity. */
async function opinion(
  session: Session,
  member: Member,
  requests: unknown,
  completion: Promise<Results>,
) {
  const { task, plan, candidate } = session;
  if (!member.requiresResults) {
    const verification = verificationIdentity(task, plan, candidate, { pending: requests, member });
    try {
      return await adjudicate(session, member, verification, requests, true);
    } catch (error) {
      if (!(error instanceof ResultsRequested)) throw error;
      task.note({ councilAwaitingResults: { member, verification } });
    }
  }
  const { verification, checks, failure } = await completion;
  if (!failure) return adjudicate(session, member, verification, checks, false);
}

async function adjudicate(
  session: Session,
  member: Member,
  verification: VerificationIdentity,
  checks: unknown,
  pending: boolean,
) {
  const { agent, task, plan, candidate, signal } = session;
  const vote = await assess(
    agent,
    task,
    plan,
    { ...candidate, verification },
    checks,
    signal,
    member,
    pending,
  );
  task.note({ councilAssessment: { member, verification, pending, vote } });
  return vote;
}

/** Combine only validated member decisions. Preserve each vote's original evidence separately. */
function join(votes: Verdict[], verification: VerificationIdentity): Verdict {
  const blocked = votes.find((v) => v.kind === 'blocked');
  if (blocked) return blocked;
  const findings = votes.flatMap((v) => (v.kind === 'rejected' ? v.findings : []));
  const research = [
    ...new Set(votes.flatMap((v) => (v.kind === 'blocked' ? [] : (v.research ?? [])))),
  ];
  const identity = {
    candidate: verification.tree,
    verification,
    ...(research.length ? { research } : {}),
  };
  if (findings.length) return { kind: 'rejected', ...identity, findings };
  const first = votes[0];
  if (first?.kind !== 'accepted' || votes.some((v) => v.kind !== 'accepted'))
    throw Error('Incomplete independent review');
  const evidence = [...new Set(votes.flatMap((v) => (v.kind === 'accepted' ? v.evidence : [])))];
  return { ...first, ...identity, evidence };
}
