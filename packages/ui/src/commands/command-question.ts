import { createElement as h, type ChangeEvent, type ReactNode, type SubmitEvent } from 'react';
import { Button } from '../controls/button.js';
import { DialogButton } from '../controls/dialog-button.js';
import { MarkdownView } from '../content/markdown-view.js';
import { retainedGateDraft } from './retained-gate-draft.js';
import { useGateSubmission } from './use-gate-submission.js';

interface Props {
  question: string;
  send(answer: string): Promise<void>;
  identity?: string;
  label?: string;
  customReview?: { title: string; content(send: Props['send']): ReactNode };
}

const useAnswerDraft = retainedGateDraft<string>();

/** Open either a written answer or a typed review through the same dialog control. */
export function CommandQuestion({ question, send, identity, label, customReview }: Props) {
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
        : h(AnswerForm, { question, send: complete, identity });
    },
  });
}

const failedAnswer = 'The answer could not be submitted.';

function AnswerForm({ question, identity, send }: Pick<Props, 'question' | 'identity' | 'send'>) {
  const draft = useAnswerDraft(identity, () => '');
  const { pending, error, submit } = useGateSubmission(identity, send, draft.clear, failedAnswer);
  const complete = (event: SubmitEvent) => {
    event.preventDefault();
    if (draft.value.trim()) submit(draft.value);
  };
  return h(
    'form',
    { className: 'arc-answer-form', onSubmit: complete },
    h(MarkdownView, { content: question, message: true }),
    h(
      'label',
      null,
      'Answer',
      h('textarea', {
        value: draft.value,
        required: true,
        onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
          const value = event.currentTarget.value;
          draft.update(() => value);
        },
      }),
    ),
    h(Button, { type: 'submit', disabled: pending || !draft.value.trim() }, 'Send answer'),
    error && h('p', { role: 'alert' }, error),
  );
}
