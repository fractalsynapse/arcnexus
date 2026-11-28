import { createElement as h } from 'react';
import { CheckboxField, DialogButton, Tooltip } from '../../../../packages/ui/src/index.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';
import { ActiveProject } from './active-project.js';
import { useFileScope } from './file-scope.js';
import { SaveFile } from './save-file.js';

/** Keep file actions in the same heading area as the active project. */
export function FileContext({ binding }: { binding: WebCommands }) {
  const file = useFileScope();
  return h(
    'div',
    { className: 'arc-platform-inline' },
    h(ActiveProject),
    file.project && file.route && h(FileActions, { binding }),
  );
}

function FileActions({ binding }: { binding: WebCommands }) {
  const { editing, route } = useFileScope();
  return h(
    'div',
    { className: 'arc-platform-inline' },
    route?.kind === 'goals' &&
      h(DialogButton, {
        icon: 'metrics',
        title: 'Progress',
        children: h('p', null, 'A verified measure is required to display goal progress.'),
      }),
    h(EditFile),
    editing && h(SaveFile, { binding }),
  );
}

function EditFile() {
  const { canEdit, detail, editing, edit, revisionPending, revisions } = useFileScope();
  const checkbox = h(CheckboxField, {
    label: 'Edit',
    checked: editing,
    disabled: !detail.value || !canEdit,
    onChange: edit,
  });
  if (canEdit) return checkbox;
  const label =
    detail.value?.entry.editable === false && !revisions.historical
      ? 'This Markdown file has no eligible owning steward.'
      : revisionPending
        ? 'Checking for the latest project revision.'
        : revisions.latest.error
          ? 'This file is unavailable at the current project revision.'
          : 'Historical revisions are read-only. Select Latest revision to edit.';
  return h(Tooltip, { label, focusAnchor: true }, checkbox);
}
