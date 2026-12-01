import { createElement as h, type ReactNode, type SubmitEvent } from 'react';
import type { HumanQuestionDetails } from '../../../architecture/src/browser.js';
import {
  QuestionAnswerFields,
  questionAnswer,
  type AnswerDraft,
} from './question-answer-fields.js';
import { Button } from '../controls/button.js';
import { DialogButton } from '../controls/dialog-button.js';
import { MarkdownView } from '../content/markdown-view.js';
import { retainedGateDraft } from './retained-gate-draft.js';
import { useGateSubmission } from './use-gate-submission.js';

interface Props {
  question: string;
  details?: HumanQuestionDetails;
  send(answer: string): Promise<void>;
  identity?: string;
  label?: string;
  customReview?: { title: string; content(send: Props['send']): ReactNode };
}

const useAnswerDraft = retainedGateDraft<AnswerDraft>();

/** Open either a written answer or a typed review through the same dialog control. */
export function CommandQuestion({ question, details, send, identity, label, customReview }: Props) {
  const title = customReview?.title ?? 'Answer question';
  return h(DialogButton, {
    title,
    label: label ?? title,
    accessibleLabel: label ?? title,
    expandable: !!customReview,
    renderContent: (close) => {
      const complete = async (answer: string) => {
        await send(answer);
        close();
      };
      return customReview
        ? customReview.content(complete)
        : h(AnswerForm, { question, details, send: complete, identity });
    },
  });
}

const failedAnswer = 'The answer could not be submitted.';

function AnswerForm({
  question,
  details,
  identity,
  send,
}: Pick<Props, 'question' | 'details' | 'identity' | 'send'>) {
  const choices = details?.choices ?? [];
  const draft = useAnswerDraft(identity, () => ({ text: '' }));
  const answer = questionAnswer(choices, draft.value);
  const { pending, error, submit } = useGateSubmission(identity, send, draft.clear, failedAnswer);
  const complete = (event: SubmitEvent) => {
    event.preventDefault();
    if (answer.trim()) submit(answer);
  };
  return h(
    'form',
    { className: 'arc-answer-form', onSubmit: complete },
    h(
      'div',
      { className: 'arc-answer-prompt' },
      h(MarkdownView, { content: question, message: true }),
    ),
    details?.context && h(MarkdownView, { content: details.context, message: true }),
    h(QuestionAnswerFields, { choices, draft: draft.value, update: draft.update }),
    h(Button, { type: 'submit', disabled: pending || !answer.trim() }, 'Send answer'),
    error && h('p', { role: 'alert' }, error),
  );
}
