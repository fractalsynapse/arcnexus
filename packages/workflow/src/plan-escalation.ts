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
  return recordEscalation(session, plan, feedback, {
    scope,
    question,
    details: { context: reason },
  });
}

type Escalation = Extract<RevisionFeedback, { kind: 'escalation' }>;
type Clarification = EscalationQuestion['gate'] & { answer: string; evidence?: string };

/** Return a Director's already answered question to the unchanged caller in the same position. */
function recordEscalation(
  session: TaskSession,
  plan: Plan,
  feedback: Escalation,
  gate: EscalationQuestion['gate'],
): PendingEscalation {
  const answered = answeredDirectorQuestion(session, feedback);
  const evidence = [
    ...new Set([...feedback.evidence, ...(answered?.evidence ? [answered.evidence] : [])]),
  ];
  const question = { gate: answered ? directorGate(answered) : gate, evidence, plan };
  if (answered)
    session.record({
      escalationQuestion: question,
      feedback: { kind: 'answer', question: answered.question, answer: answered.answer, evidence },
    });
  else session.record({ escalationQuestion: question });
  return { question, answered: Boolean(answered) };
}

/** Scope retained Director answers to this exact escalation after the last committed position. */
function answeredDirectorQuestion(session: TaskSession, feedback: Escalation) {
  const events = session.history?.() ?? [];
  const position = events.findLastIndex((event) => 'plan' in event || 'position' in event);
  const pending = events.slice(position + 1);
  const origin = pending.findLastIndex(
    (event) => 'feedback' in event && isDeepStrictEqual(event.feedback, feedback),
  );
  if (origin < 0) return;
  const director = session.capture.project.director;
  return pending
    .slice(origin + 1)
    .flatMap((event) =>
      'clarification' in event &&
      event.actor.component === director?.component &&
      event.actor.activity === director.activity
        ? [event.clarification]
        : [],
    )
    .findLast((item): item is Clarification =>
      Boolean(item.scope && item.question && item.answer?.trim() && !item.review),
    );
}

/** Keep the answer and evidence separate from the public question identity. */
function directorGate({ scope, question, details, review }: Clarification) {
  return { scope, question, details, review };
}

/** Restore the exact question and any reply already recorded at this position. */
export function retainedEscalation(events: readonly TaskEvent[]): PendingEscalation | undefined {
  const index = events.findLastIndex((event) => 'escalationQuestion' in event);
  const pending = events[index];
  if (!pending || !('escalationQuestion' in pending)) return;
  const question = pending.escalationQuestion;
  const answered = events
    .slice(index)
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
