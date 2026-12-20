import { createElement as h } from 'react';
import { operations } from './command-binding.js';
import { CheckboxField } from '../controls/checkbox-field.js';
import { CommandTrigger } from './command-trigger.js';
import { InstructionField } from './instruction-field.js';
import { OperationField } from './operation-field.js';
import { useComposer, type ComposerProps } from './use-composer.js';

export function Composer(props: ComposerProps) {
  const composer = useComposer(props);
  const { operation, enabled, send, error, commandOptions } = composer;
  return h(
    'form',
    { className: 'arc-composer', onSubmit: send },
    h(InstructionField, composer),
    h(OperationField, composer),
    h(CommandTrigger, { state: props.state, binding: props.binding, operation, enabled }),
    commandOptions.length > 0 &&
      h(
        'div',
        {
          className: 'arc-operation-options',
          role: 'group',
          'aria-label': operations[operation] + ' options',
        },
        commandOptions.map(({ id, label, checked, onChange }) =>
          h(CheckboxField, { key: id, label, checked, onChange }),
        ),
      ),
    error && h('p', { role: 'alert', className: 'arc-composer-error' }, error),
  );
}
