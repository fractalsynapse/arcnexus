import { createElement as h, Fragment } from 'react';
import { FormSection, Tabs } from '../../../../packages/ui/src/index.js';
import { ArchitectureTextField } from './architecture-text-field.js';
import { ArchitectureYamlList } from './architecture-yaml-list.js';
import { ArchitectureInstructionsField } from './architecture-instructions-field.js';
import type { PurposeFamily } from './architecture-reference-purpose.js';
import type { YamlFields } from './architecture-yaml-patch.js';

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
      activityList(fields, path, 'verification', 'Verification'),
    ],
  });
}

function activityBindings(fields: YamlFields, path: string[]) {
  const operation = activityList(fields, path, 'operations', 'Operations', {
    textKey: 'operation',
    reference: 'operations',
  });
  const standards = activityList(fields, path, 'standards', 'Standards', {
    reference: 'standards',
  });
  return h(
    'div',
    { className: 'arc-platform-stack' },
    [operation, standards].map(({ title, content }) =>
      h(FormSection, { key: title, title }, content),
    ),
  );
}

function activityList(
  fields: YamlFields,
  path: string[],
  key: string,
  title: string,
  options?: { textKey?: string; reference?: PurposeFamily },
) {
  return {
    title,
    content: h(ArchitectureYamlList, { ...fields, ...options, path: [...path, key], label: title }),
  };
}
