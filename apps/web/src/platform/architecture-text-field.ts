import { createElement as h, useId, type ChangeEvent } from 'react';
import { GrowingTextarea } from '../../../../packages/ui/src/index.js';
import { yamlValue, type YamlFields, type YamlPath } from './architecture-yaml-patch.js';

type Properties = Pick<YamlFields, 'document' | 'update'> & {
  path: YamlPath;
  label: string;
  description?: string;
  multiline?: boolean;
  hideLabel?: boolean;
};

/** Bind a field to its exact YAML scalar path across form groups and ordered lists. */
export function ArchitectureTextField({
  document,
  update,
  path,
  label,
  description,
  multiline,
  hideLabel,
}: Properties) {
  const help = useId();
  const common = {
    value: String(yamlValue(document, path) ?? ''),
    'aria-label': hideLabel ? label : undefined,
    'aria-describedby': description && update ? help : undefined,
    readOnly: !update,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update?.(path, event.currentTarget.value),
  };
  const field = multiline
    ? h(GrowingTextarea, { ...common, className: 'arc-architecture-textarea' })
    : h('input', common);
  if (hideLabel) return field;
  return h(
    'div',
    { className: 'arc-field' },
    h('label', null, label, field),
    description && update && h('small', { className: 'arc-form-hint', id: help }, description),
  );
}
