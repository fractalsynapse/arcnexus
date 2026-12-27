import { createElement as h, Fragment } from 'react';
import { FormSection, Tabs } from '../../../../packages/ui/src/index.js';
import { ArchitectureTextField } from './architecture-text-field.js';
import { ArchitectureYamlList } from './architecture-yaml-list.js';
import { ArchitectureInstructionsField } from './architecture-instructions-field.js';
import type { PurposeFamily } from './architecture-reference-purpose.js';
import { yamlValue, type YamlFields } from './architecture-yaml-patch.js';

/** Keep activity instructions and references in separate views of the same YAML draft. */
export function ArchitectureActivityEditor({
  fields,
  path,
  host,
  label,
}: {
  fields: YamlFields;
  path: string[];
  host: boolean;
  label: string;
}) {
  return h(
    Fragment,
    null,
    h(
      'div',
      { className: 'arc-architecture-activity-fields' },
      h(ArchitectureTextField, { ...fields, path: [...path, 'role'], label: 'Role' }),
      !host &&
        h(ArchitectureTextField, {
          ...fields,
          path: [...path, 'profile'],
          label: 'Execution profile',
        }),
    ),
    activityTabs(fields, path, label),
  );
}

function activityTabs(fields: YamlFields, path: string[], label: string) {
  return h(Tabs, {
    label: label + ' activity fields',
    divided: true,
    sections: [
      {
        title: 'Instructions',
        content: h(ArchitectureInstructionsField, { fields, path: [...path, 'instructions'] }),
      },
      { title: 'Bindings', content: activityBindings(fields, path) },
      { title: 'Verification', content: verification(fields, path) },
    ],
  });
}

function activityBindings(fields: YamlFields, path: string[]) {
  const service = yamlValue(fields.document, [...path, 'service']);
  const sections = [
    activityList(fields, [...path, 'shell'], 'commands', 'Commands', { entry: 'command' }),
    activityList(fields, [...path, 'shell'], 'include', 'Groups', { entry: 'group' }),
    activityList(fields, [...path, 'data'], 'resources', 'Relations', { entry: 'relation' }),
    service && !Array.isArray(service)
      ? activityList(fields, [...path, 'service'], 'observe', 'Observed services', {
          entry: 'observed service',
        })
      : activityList(fields, path, 'service', 'Managed services', { entry: 'managed service' }),
    activityList(fields, path, 'standards', 'Standards', {
      reference: 'standards',
      entry: 'standard',
    }),
  ];
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(ArchitectureTextField, { ...fields, path: [...path, 'environment'], label: 'Environment' }),
    sections.map(section),
  );
}

function verification(fields: YamlFields, path: string[]) {
  const gate = ['activityFlow', 'verification'];
  const name = path.at(-1);
  const after = yamlValue(fields.document, [...gate, 'after']);
  const order = yamlValue(fields.document, ['activityFlow', 'sequence']);
  const shared = after && Array.isArray(order) && order.includes(name);
  const checks = { textKey: 'command', entry: 'required command' };
  return h(
    'div',
    { className: 'arc-platform-stack' },
    shared
      ? h('p', null, 'The Host runs mandatory checks after ', String(after), '.')
      : section(activityList(fields, path, 'verification', 'Required commands', checks)),
    name === after &&
      section(activityList(fields, gate, 'commands', 'Sequence verification', checks)),
    name === after &&
      section(
        activityList(fields, gate, 'optionalDuring', 'Available as optional checks during', {
          entry: 'activity',
        }),
      ),
    name !== after &&
      section(
        activityList(fields, [...path, 'shell'], 'optionalChecks', 'Optional checks', {
          textKey: 'command',
          entry: 'optional check',
        }),
      ),
  );
}

function section({ title, content }: ReturnType<typeof activityList>) {
  return h(FormSection, { key: title, title }, content);
}

function activityList(
  fields: YamlFields,
  path: string[],
  key: string,
  title: string,
  options: { entry: string; textKey?: string; reference?: PurposeFamily },
) {
  return {
    title,
    content: h(ArchitectureYamlList, { ...fields, ...options, path: [...path, key], label: title }),
  };
}
