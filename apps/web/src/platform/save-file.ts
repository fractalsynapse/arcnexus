import { createElement as h, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { Button, useCommandAction, useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';
import { useFileScope } from './file-scope.js';

/** Submit an exact draft for independent review at the bound project revision. */
export function SaveFile({ binding }: { binding: WebCommands }) {
  const file = useFileScope();
  const { navigate } = useWorkspaceRoute();
  const commands = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  const { pending, perform, error } = useCommandAction();
  const [submitted, record] = useState<string>();
  const save = fileSubmission(file, binding);
  if (!save) return null;
  const { content, command, returnTo, submit } = save;
  const current = file.canEdit;
  const ready = submit && current && commands.supported.includes(command);
  const disabled = !ready || pending || submitted === content;
  return h(SaveControls, {
    disabled,
    current,
    pending,
    submitted: submitted === content,
    error,
    submit: (event) =>
      void perform(async () => {
        await submit!();
        record(content);
        if (returnTo) navigate?.(event, returnTo);
      }, 'The file draft could not be submitted.'),
  });
}

function fileSubmission(file: ReturnType<typeof useFileScope>, binding: WebCommands) {
  const {
    route,
    detail: { value },
    revision,
    draft: content,
  } = file;
  if (!route || !value || !revision || content === undefined) return;
  const { view, workspace } = route;
  return {
    content,
    command: workspace.command,
    returnTo: view.returnToRun ? workspace.run.path : undefined,
    submit:
      content !== value.content
        ? view.submission?.(binding, { id: value.entry.id, revision, content })
        : undefined,
  };
}

function SaveControls({
  disabled,
  current,
  pending,
  submitted,
  error,
  submit,
}: {
  disabled: boolean;
  current: boolean;
  pending: boolean;
  submitted: boolean;
  error: string;
  submit: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return h(
    'div',
    { className: 'arc-platform-inline' },
    h(Button, { disabled, onClick: submit }, pending ? 'Submitting…' : 'Save'),
    !current && h('small', { role: 'status' }, 'Select Latest revision to submit this edit.'),
    submitted && h('small', { role: 'status' }, 'Submitted for review.'),
    error && h('small', { role: 'alert' }, error),
  );
}
