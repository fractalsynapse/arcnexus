import { createElement as h } from 'react';
import {
  type ArchitectureReview,
  architectureReviewLabel,
  describeArchitectureDecision,
  readArchitectureDecision,
} from '../../../../packages/architecture/src/review.js';
import { ArchitectureReviewContent } from './architecture-review-content.js';
import { ArchitectureProposalDialog } from './architecture-proposal-dialog.js';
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
  const review = question.review;
  const architecture = review && 'kind' in review ? review : undefined;
  return h(
    'div',
    { className: 'arc-plan-question', 'data-waiting': waiting || undefined },
    !waiting &&
      review &&
      h('strong', null, architecture ? 'Architecture review' : 'Objective review'),
    !review && !waiting && h(QuestionSection, { label: 'Question', content: question.question }),
    question.answer !== undefined
      ? h(QuestionSection, {
          label: review ? 'Decision' : 'Answer',
          content: displayedAnswer(question, question.answer),
        })
      : gate && binding.answer && h(QuestionAction, { gate, binding, review, architecture }),
    architecture && !waiting && h(ArchitectureProposalDialog, { review: architecture }),
  );
}

function QuestionAction({
  gate,
  binding,
  review,
  architecture,
}: {
  gate: NonNullable<CommandState['gate']>;
  binding: CommandBinding;
  review?: Question['review'];
  architecture?: ArchitectureReview;
}) {
  return h(CommandQuestion, {
    key: gate.key,
    identity: gate.key,
    label: architecture ? architectureReviewLabel : 'Question',
    question: gate.question,
    review: review && !('kind' in review) ? review : undefined,
    customReview: architecture && {
      title: architectureReviewLabel,
      content: (send) =>
        h(ArchitectureReviewContent, { review: architecture, identity: gate.key, send }),
    },
    send: (answer) => binding.answer!(gate.key, answer),
  });
}

/** Resolve the current gate before exposing an answer control for this journal entry. */
export function relatedGate(question: Question, command: CommandState, execution?: string) {
  const { gate } = command;
  if (!gate || command.execution !== execution) return;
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

function displayedAnswer({ review }: Question, answer: string) {
  if (!review) return answer;
  try {
    if ('kind' in review)
      return describeArchitectureDecision(readArchitectureDecision(answer, review));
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
