import { useState } from 'react';
import type { CommandBinding, CommandState, Operation } from './command-binding.js';

export interface CommandOption {
  id: string;
  operation: Operation;
  label: string;
  defaultChecked?: boolean;
}

/** Keep each configured setting with its command and current project scope. */
export function useCommandOptions(
  binding: CommandBinding,
  operation: Operation,
  state: CommandState,
) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  if (!state.supported.includes(operation)) return [];
  return (binding.options ?? [])
    .filter((option) => option.operation === operation)
    .map((option) => {
      const key = operation + ':' + option.id;
      return {
        ...option,
        checked: checked[key] ?? option.defaultChecked ?? false,
        onChange: (value: boolean) => setChecked((current) => ({ ...current, [key]: value })),
      };
    });
}
