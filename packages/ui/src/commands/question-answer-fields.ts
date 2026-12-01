import { createElement as h, useId, type ChangeEvent } from 'react';

export interface AnswerDraft {
  selected?: number | 'write-in';
  text: string;
}

interface Props {
  choices: readonly string[];
  draft: AnswerDraft;
  update(change: (current: AnswerDraft) => AnswerDraft): void;
}

/** Offer the agent's answers and retain a separate written response for the same gate. */
export function QuestionAnswerFields({ choices, draft, update }: Props) {
  const name = useId();
  const select = (selected: AnswerDraft['selected']) =>
    update((current) => ({ ...current, selected }));
  const showText = !choices.length || draft.selected === 'write-in';
  return h(
    'div',
    { className: 'arc-answer-fields' },
    choices.length > 0 &&
      h(
        'fieldset',
        { className: 'arc-answer-choices' },
        h('legend', null, 'Choose an answer'),
        ...choices.map((choice, index) => radio(name, choice, index, draft, select)),
        radio(name, 'Write my own answer', 'write-in', draft, select),
      ),
    showText && h(WrittenAnswer, { draft, update }),
  );
}

/** Retain the full operator draft while switching between answers. */
function WrittenAnswer({ draft, update }: Pick<Props, 'draft' | 'update'>) {
  return h(
    'label',
    null,
    'Answer',
    h('textarea', {
      value: draft.text,
      required: true,
      onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
        const text = event.currentTarget.value;
        update((current) => ({ ...current, text }));
      },
    }),
  );
}

/** Use native radio semantics for keyboard and screen reader access. */
function radio(
  name: string,
  choice: string,
  id: NonNullable<AnswerDraft['selected']>,
  draft: AnswerDraft,
  select: (id: NonNullable<AnswerDraft['selected']>) => void,
) {
  return h(
    'label',
    { key: id, className: 'arc-answer-choice' },
    h('input', { type: 'radio', name, checked: draft.selected === id, onChange: () => select(id) }),
    h('span', null, choice),
  );
}

/** Submit the exact selected response or the operator's verbatim write-in. */
export function questionAnswer(choices: readonly string[], { text, selected }: AnswerDraft) {
  if (!choices.length || selected === 'write-in') return text;
  return typeof selected === 'number' ? (choices[selected] ?? '') : '';
}
