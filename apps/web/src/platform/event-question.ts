import { createElement as h } from 'react';
import { readObjectiveDecision } from '../../../../packages/planner/src/objective-review.js';
import {
  CommandQuestion,
  MarkdownView,
  type CommandBinding,
  type CommandState,
} from '../../../../packages/ui/src/index.js';
import type { Question } from './timeline-groups.js';

interface QuestionProps {
  question: Question;
  command: CommandState;
  binding: CommandBinding;
  execution?: string;
}

export function EventQuestion({ question, command, binding, execution }: QuestionProps) {
  const gate = relatedGate(question, command, execution);
  const waiting = question.answer === undefined && !!gate;
  return h(
    'div',
    { className: 'arc-plan-question', 'data-waiting': waiting || undefined },
    !waiting && h('strong', null, question.review ? 'Objective review' : 'Question'),
    !question.review && !waiting && h(MarkdownView, { content: question.question, message: true }),
    question.answer !== undefined
      ? h(AnsweredQuestion, {
          answer: displayedAnswer(question, question.answer),
          review: !!question.review,
        })
      : gate &&
          binding.answer &&
          h(CommandQuestion, {
            key: gate.key,
            identity: gate.key,
            label: 'Question',
            question: gate.question,
            review: gate.review,
            send: (answer) => binding.answer!(gate.key, answer),
          }),
  );
}

function relatedGate(question: Question, command: CommandState, execution?: string) {
  const { gate } = command;
  if (!gate || command.execution !== execution) return;
  const matches = question.review
    ? question.review.id === gate.review?.id
    : question.question === gate.question;
  return matches ? gate : undefined;
}

function AnsweredQuestion({ answer, review }: { answer: string; review: boolean }) {
  return h(
    'div',
    null,
    review ? null : h('strong', null, 'Answer'),
    h(MarkdownView, { content: answer, message: true }),
  );
}

function displayedAnswer({ review }: Question, answer: string) {
  if (!review) return answer;
  try {
    const choice = readObjectiveDecision(answer, review);
    if (choice.action === 'approve') {
      const titles = review.drafts
        .filter(({ id }) => choice.selected.includes(id))
        .map(({ title }) => title);
      return (review.readOnly ? 'Selected ' : 'Approved ') + titles.join(', ');
    }
    if (choice.action === 'revise') return choice.feedback ?? 'Submitted revised wording';
    return 'Declined';
  } catch {
    return answer;
  }
}
