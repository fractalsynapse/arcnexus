import { isDeepStrictEqual } from 'node:util';
import type { Plan, RevisionFeedback } from '../../direction/src/index.js';
import type { answerTaskQuestion } from './assembly.js';
import type { EscalationQuestion, TaskEvent, TaskSession } from './services.js';

export interface PendingEscalation {
  question: EscalationQuestion;
  answered: boolean;
}

/** Retain an operator question if Direction leaves the pending assignment sequence unchanged. */
export function openEscalation(
  session: TaskSession,
  prior: Plan,
  plan: Plan,
  completed: number,
  feedback?: RevisionFeedback,
): PendingEscalation | undefined {
  if (
    feedback?.kind !== 'escalation' ||
    !isDeepStrictEqual(pendingSequence(prior, completed), pendingSequence(plan, completed))
  )
    return;
  const { requester, activity, question, evidence, reason } = feedback;
  const scope = JSON.stringify([
    'activity-escalation',
    session.capture.source.revision,
    requester,
    activity,
    evidence,
  ]);
  const escalationQuestion = {
    gate: { scope, question, details: { context: reason } },
    evidence,
    plan,
  };
  session.record({ escalationQuestion });
  return { question: escalationQuestion, answered: false };
}

/** Restore the exact question and any reply already recorded at this position. */
export function retainedEscalation(events: readonly TaskEvent[]): PendingEscalation | undefined {
  const index = events.findLastIndex((event) => 'escalationQuestion' in event);
  const pending = events[index];
  if (!pending || !('escalationQuestion' in pending)) return;
  const question = pending.escalationQuestion;
  const answered = events
    .slice(index + 1)
    .some(
      (event) =>
        'feedback' in event &&
        event.feedback.kind === 'answer' &&
        event.feedback.question === question.gate.question,
    );
  return { question, answered };
}

/** Return an external result to the original scope before committing the retained plan. */
export async function answerEscalation(
  session: TaskSession,
  { question: { gate, evidence }, answered }: PendingEscalation,
  ask: (
    question: Parameters<typeof answerTaskQuestion>[0],
    gate: EscalationQuestion['gate'],
  ) => ReturnType<typeof answerTaskQuestion>,
) {
  if (answered) return;
  const feedback = await ask({ kind: 'question', question: gate.question, evidence }, gate);
  if ('reason' in feedback) return feedback;
  session.record({ feedback });
}

/** Intent describes the assignment while its owner, scope and dependencies determine runnable work. */
function pendingSequence(plan: Plan, completed: number) {
  return plan.milestones.slice(completed).map(({ intent: _intent, ...milestone }) => milestone);
}
