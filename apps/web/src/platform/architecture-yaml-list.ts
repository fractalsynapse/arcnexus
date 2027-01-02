import { createElement as h, type ReactNode } from 'react';
import { stringify } from 'yaml';
import { LongMarkdownField, OrderedInputs, YamlView } from '../../../../packages/ui/src/index.js';
import { yamlPath, yamlValue, type YamlPath, type YamlFields } from './architecture-yaml-patch.js';
import { ArchitectureTextField } from './architecture-text-field.js';
import {
  ArchitectureReferencePurpose,
  type PurposeFamily,
} from './architecture-reference-purpose.js';

interface Props extends YamlFields {
  path: YamlPath;
  label: string;
  description?: string;
  prose?: boolean;
  textKey?: string;
  multiline?: boolean;
  entry?: string;
  reference?: PurposeFamily;
  nested?: { key: string; label: string; entry: string };
}

/** Edit supported list values in the same YAML draft, with optional ordering and membership controls. */
export function ArchitectureYamlList(props: Props): ReactNode {
  const { document, editList, path, label, description, entry, textKey, reference } = props;
  const entries = yamlValue(document, path);
  const values = Array.isArray(entries) ? entries : [];
  const add = entry &&
    editList && {
      label: 'Add ' + entry,
      action: () =>
        editList(path, { add: textKey && textKey !== 'command' ? { [textKey]: '' } : '' }),
    };
  return h(
    'div',
    { className: 'arc-platform-stack' },
    description && editList && h('p', { className: 'arc-form-hint' }, description),
    values.length || add
      ? h(OrderedInputs<unknown>, {
          label,
          values,
          move: !reference && editList ? (from, to) => editList(path, { from, to }) : undefined,
          remove: entry && editList ? (index) => editList(path, { remove: index }) : undefined,
          add: add || undefined,
          render: (value, index) => entryFields(props, value, index),
        })
      : h(
          'p',
          { className: 'arc-form-hint' },
          editList ? 'No entries yet. Use Raw to add them.' : 'No entries recorded.',
        ),
  );
}

function listEntry(
  { document, update, path, label, prose, textKey, multiline, reference }: Props,
  value: unknown,
  index: number,
) {
  const item = [...yamlPath(path), index];
  const name = label + ' item ' + (index + 1);
  if (prose && typeof value === 'string')
    return h(LongMarkdownField, {
      label: name,
      body: value,
      edit: update && ((text: string) => update(item, text)),
    });
  const field = typeof value === 'string' || !textKey ? item : [...item, textKey];
  const text = yamlValue(document, field);
  if (typeof text !== 'string') return h(YamlView, { content: stringify(value) });
  const input = h(ArchitectureTextField, {
    document,
    update,
    path: field,
    label: name,
    multiline,
    hideLabel: true,
  });
  return reference && update ? editableReference(input, reference, text) : input;
}

function editableReference(input: ReactNode, family: PurposeFamily, id: string) {
  return h(
    'div',
    { className: 'arc-architecture-reference' },
    input,
    h(ArchitectureReferencePurpose, { family, id }),
  );
}

/** Keep conditional references adjacent to their capability when reordering the list. */
function entryFields(props: Props, value: unknown, index: number) {
  const input = listEntry(props, value, index);
  const { nested, document, update, editList, path } = props;
  if (!nested) return input;
  return h(
    'div',
    { className: 'arc-platform-stack' },
    input,
    h(ArchitectureYamlList, {
      document,
      update,
      editList,
      path: [...yamlPath(path), index, nested.key],
      label: nested.label,
      entry: nested.entry,
    }),
  );
}
