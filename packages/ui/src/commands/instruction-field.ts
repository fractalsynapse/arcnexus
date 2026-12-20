import { createElement as h } from 'react';
import type { ChangeEvent } from 'react';
import { GrowingTextarea } from '../controls/growing-textarea.js';

export function InstructionField({
  instruction,
  setInstruction,
}: {
  instruction: string;
  setInstruction: (value: string) => void;
}) {
  return h(
    'label',
    { className: 'arc-instruction' },
    h('span', null, 'Instruction ', h('small', null, 'optional')),
    h(GrowingTextarea, {
      value: instruction,
      placeholder: 'Add an instruction…',
      onChange: ({ currentTarget }: ChangeEvent<HTMLTextAreaElement>) =>
        setInstruction(currentTarget.value),
    }),
  );
}
