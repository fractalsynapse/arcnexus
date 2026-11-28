import { createElement as h, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { Button, useCommandAction, useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';
import { definitionIssues } from '../../../../packages/architecture/src/catalog-schema.js';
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
  const { content, phase, submit } = save;
  const current = file.canEdit;
  const ready = submit && current && commands.supported.includes(phase);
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
        if (phase === 'architect') navigate?.(event, '/architect/');
      }, 'The file draft could not be submitted.'),
  });
}

function fileSubmission(file: ReturnType<typeof useFileScope>, binding: WebCommands) {
  const {
    route,
    detail: { value },
    revision,
    draft: content,
    document,
  } = file;
  if (!route || !value || !revision || content === undefined) return;
  const { id } = value.entry;
  const draft = { id, revision, content };
  let submit: (() => Promise<void>) | undefined;
  if (content !== value.content) {
    if (route.phase === 'architect') {
      const invalid = !document && definitionIssues(route.kind, id, content).length;
      if (!invalid && binding.saveArchitecture)
        submit = () =>
          binding.saveArchitecture!({
            ...draft,
            family: route.kind,
            ...(document && { document: true }),
          });
    } else if (binding.saveGuide) {
      const kind = route.kind === 'objectives' ? 'objectives' : undefined;
      submit = () => binding.saveGuide!({ ...draft, kind });
    }
  }
  return { content, phase: route.phase, submit };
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
