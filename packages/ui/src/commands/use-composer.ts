import { useState, type FormEvent } from 'react';
import type { Operation, CommandState } from './command-binding.js';
import type { DockProps } from './command-panel.js';
import { useCommandOptions } from './command-options.js';
import { useCommandAction } from './use-command-action.js';

const launchOperations: readonly Operation[] = ['plan', 'architect', 'run'];

export interface ComposerProps extends DockProps {
  state: CommandState;
}

export function useComposer(props: ComposerProps) {
  const { binding, workspace, state } = props;
  const [instruction, setInstruction] = useState('');
  const { pending, error, perform } = useCommandAction();
  const command = useWorkspaceOperation(props);
  const { operation } = command;
  const enabled = Boolean(binding.submit && state.supported.includes(operation)) && !pending;
  const commandOptions = useCommandOptions(binding, operation, state);
  const send = useSubmit({
    binding,
    workspace,
    instruction,
    operation,
    enabled,
    commandOptions,
    setInstruction,
    perform,
  });
  return {
    instruction,
    setInstruction,
    ...command,
    enabled,
    send,
    error,
    commandOptions,
  };
}

function useWorkspaceOperation({ workspace, defaultOperation, state }: ComposerProps) {
  const [selection, select] = useState<{ workspace: string; operation: Operation }>();
  const options = state.supported.length ? state.supported : launchOperations;
  const operation = selectOperation(
    options,
    selection?.workspace === workspace ? selection.operation : undefined,
    defaultOperation,
  );
  return {
    operation,
    options,
    setSelection: (value: Operation) => select({ workspace, operation: value }),
  };
}

function selectOperation(
  options: readonly Operation[],
  selection?: Operation,
  defaultOperation?: Operation,
): Operation {
  if (selection && options.includes(selection)) return selection;
  if (options.includes('steer')) return 'steer';
  if (defaultOperation && options.includes(defaultOperation)) return defaultOperation;
  return options[0] ?? 'plan';
}

interface ComposerSubmission extends Pick<DockProps, 'binding' | 'workspace'> {
  instruction: string;
  operation: Operation;
  enabled: boolean;
  commandOptions: ReturnType<typeof useCommandOptions>;
  setInstruction(update: (current: string) => string): void;
  perform: ReturnType<typeof useCommandAction>['perform'];
}

function useSubmit({
  binding,
  workspace,
  instruction,
  operation,
  enabled,
  commandOptions,
  setInstruction,
  perform,
}: ComposerSubmission) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!binding.submit || !enabled) return;
    void perform(async () => {
      await binding.submit!({
        operation,
        instruction,
        workspace,
        ...(commandOptions.length > 0 && {
          options: Object.fromEntries(commandOptions.map(({ id, checked }) => [id, checked])),
        }),
      });
      setInstruction((current) => (current === instruction ? '' : current));
    }, 'Command could not be submitted.');
  };
}
