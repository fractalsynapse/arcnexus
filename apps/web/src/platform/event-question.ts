import { createElement as h } from 'react';
import {
  CommandQuestion,
  MarkdownView,
  type CommandBinding,
  type CommandState,
} from '../../../../packages/ui/src/index.js';
import { useExecution } from './execution-scope.js';
import type { RunReview } from './run-review.js';
import type { Question } from './timeline-groups.js';

interface QuestionProps {
  question: Question;
  command?: CommandState;
  binding: Pick<CommandBinding, 'answer'>;
  execution?: string;
}

export function EventQuestion({ question, command, binding, execution }: QuestionProps) {
  const gate = relatedGate(question, command, execution);
  const waiting = question.answer === undefined && !!gate;
  const { source } = useExecution();
  const review = question.review && source.review?.(question.review);
  return h(
    'div',
    { className: 'arc-plan-question', 'data-waiting': waiting || undefined },
    !waiting && review && h('strong', null, review.label),
    !review && !waiting && h(QuestionSection, { label: 'Question', content: question.question }),
    question.answer !== undefined
      ? h(QuestionSection, {
          label: question.review ? 'Decision' : 'Answer',
          content: displayedAnswer(review, question.answer),
        })
      : gate &&
          binding.answer &&
          (!question.review || review?.action) &&
          h(QuestionAction, { gate, binding, review }),
    !waiting && review?.receipt,
  );
}

function QuestionAction({
  gate,
  binding,
  review,
}: {
  gate: NonNullable<CommandState['gate']>;
  binding: Pick<CommandBinding, 'answer'>;
  review?: RunReview;
}) {
  const customReview = review?.action?.(gate.key);
  return h(CommandQuestion, {
    key: gate.key,
    identity: gate.key,
    label: customReview ? undefined : 'Question',
    question: gate.question,
    details: gate.details,
    customReview,
    send: (answer) => binding.answer!(gate.key, answer),
  });
}

/** Resolve the current gate before exposing an answer control for this journal entry. */
export function relatedGate(question: Question, command?: CommandState, execution?: string) {
  const gate = command?.gate;
  if (!gate || command?.execution !== execution) return;
  const matches = question.review
    ? question.review.id === gate.review?.id
    : question.question === gate.question;
  return matches ? gate : undefined;
}

function QuestionSection({
  label,
  content,
}: {
  label: 'Question' | 'Answer' | 'Decision';
  content: string;
}) {
  return h(
    'section',
    {
      className: 'arc-plan-question-part',
      'aria-label': label,
      'data-response': label !== 'Question' || undefined,
    },
    h('strong', null, label),
    h(MarkdownView, { content, message: true }),
  );
}

function displayedAnswer(review: RunReview | undefined, answer: string) {
  try {
    return review?.describe(answer) ?? answer;
  } catch {
    return answer;
  }
}
