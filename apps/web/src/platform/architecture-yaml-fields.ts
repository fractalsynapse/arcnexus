import { createElement as h, type ReactElement } from 'react';
import {
  CheckboxField,
  Disclosure,
  FormSection,
  SelectField,
} from '../../../../packages/ui/src/index.js';
import type { ArchitectureFamily } from '../../../../packages/architecture/src/file-draft.js';
import {
  modelCapabilities,
  modelCapability,
} from '../../../../packages/architecture/src/profile-capabilities.js';
import { operationApplicability } from '../../../../packages/architecture/src/catalog-schema.js';
import { yamlValue, type YamlFields } from './architecture-yaml-patch.js';
import { ArchitectureComponentFields } from './architecture-component-fields.js';
import { ArchitectureTextField } from './architecture-text-field.js';
import { ArchitectureYamlList } from './architecture-yaml-list.js';

/** Choose the form that understands the shape of the selected definition. */
export function ArchitectureYamlFields({
  family,
  ...fields
}: YamlFields & { family: ArchitectureFamily }): ReactElement {
  switch (family) {
    case 'components':
      return h(ArchitectureComponentFields, fields);
    case 'roles':
      return h(RoleFields, fields);
    case 'operations':
      return h(OperationFields, fields);
    case 'execution-profiles':
      return h(ProfileFields, fields);
    case 'standards':
      return h(FormSection, {
        title: 'Standard',
        children: h(ArchitectureTextField, { ...fields, path: 'document', label: 'Document' }),
      });
  }
}

function RoleFields(fields: YamlFields) {
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(
      FormSection,
      { title: 'Role' },
      h(ArchitectureTextField, { ...fields, path: 'purpose', label: 'Purpose', multiline: true }),
    ),
    ...[
      { path: 'responsibilities', label: 'Responsibilities', multiline: true },
      { path: 'instructions', label: 'Instructions', prose: true },
    ].map((list) =>
      h(
        FormSection,
        { key: list.path, title: list.label },
        h(ArchitectureYamlList, { ...fields, ...list }),
      ),
    ),
  );
}

function OperationFields(fields: YamlFields) {
  const kind = yamlValue(fields.document, 'kind');
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(ArchitectureTextField, { ...fields, path: 'purpose', label: 'Purpose', multiline: true }),
    h(FormSection, {
      title: 'Operation',
      metadata: typeof kind === 'string' && h('small', null, 'Kind · ' + kind),
      children: h(
        'div',
        { className: 'arc-platform-stack' },
        h(ArchitectureTextField, { ...fields, path: 'command', label: 'Command' }),
        h(ArchitectureTextField, { ...fields, path: 'cwd', label: 'Working directory' }),
        h(Disclosure, {
          label: 'Arguments',
          variant: 'section',
          children: h(ArchitectureYamlList, { ...fields, path: 'args', label: 'Arguments' }),
        }),
        h(Disclosure, {
          label: 'Execution settings',
          variant: 'section',
          children: () => operationSettings(fields),
        }),
      ),
    }),
  );
}

function operationSettings(fields: YamlFields) {
  const { document, update } = fields;
  const check = document.get('tool') === 'check';
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(ArchitectureTextField, { ...fields, path: 'category', label: 'Category' }),
    selector(fields, 'applicability', 'Applicability', options(operationApplicability)),
    h(CheckboxField, {
      label: 'Network access',
      checked: document.get('network') === true,
      disabled: check,
      onChange: update && ((value: boolean) => update('network', value)),
    }),
    check && h('small', { className: 'arc-form-hint' }, 'Host checks run without network access.'),
  );
}

function ProfileFields(fields: YamlFields) {
  const capability = modelCapability(String(yamlValue(fields.document, 'model') ?? ''));
  const models = modelCapabilities.map(({ id, model, harness }) => ({
    value: id,
    label: harness + ' · ' + model,
  }));
  return h(FormSection, {
    title: 'Execution profile',
    children: h(
      'div',
      { className: 'arc-platform-stack' },
      selector(fields, 'model', 'Model', models),
      selector(fields, 'reasoning', 'Reasoning', options(capability?.reasoning ?? [])),
      selector(fields, 'webSearch', 'Web search', options(capability?.webSearch ?? [])),
    ),
  });
}

function options(values: readonly string[]) {
  return values.map((value) => ({ value, label: value }));
}

function selector(
  { document, update }: YamlFields,
  field: string,
  label: string,
  options: { value: string; label: string }[],
) {
  const value = String(yamlValue(document, field) ?? '');
  if (!update) return h(ArchitectureTextField, { document, path: field, label });
  return h(SelectField<string>, {
    label,
    value: options.some((choice) => choice.value === value) ? value : '',
    placeholder: 'Choose ' + label.toLowerCase(),
    options,
    onChange: (value) => update(field, value),
  });
}
