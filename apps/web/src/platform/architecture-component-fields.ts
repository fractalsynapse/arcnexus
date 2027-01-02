import { createElement as h, type ReactElement } from 'react';
import { FormSection, LongMarkdownField, Tabs } from '../../../../packages/ui/src/index.js';
import { ArchitectureActivityFields } from './architecture-activity-fields.js';
import { ArchitectureTextField } from './architecture-text-field.js';
import { ArchitectureYamlList } from './architecture-yaml-list.js';
import { yamlValue, type YamlFields } from './architecture-yaml-patch.js';
import './architecture-form.css';

const guidance = [
  {
    title: 'Objectives',
    path: 'objectives',
    entry: 'objective',
    textKey: 'measure',
    multiline: true,
    description: 'Describe how to tell whether this component is meeting its purpose.',
  },
  {
    title: 'Constraints',
    path: 'constraints',
    entry: 'constraint',
    textKey: 'failure',
    multiline: true,
    description: 'List the outcomes or behavior this component must prevent.',
  },
  {
    title: 'Ownership',
    path: 'owns',
    entry: 'owned path',
    description: 'List the repository paths this component is responsible for.',
  },
];

/** Lay out the component definition before the guidance and existing activities. */
export function ArchitectureComponentFields(fields: YamlFields): ReactElement {
  const activities = yamlValue(fields.document, 'activities');
  return h(
    'div',
    { className: 'arc-platform-stack' },
    componentOverview(fields),
    componentGuidance(fields),
    dependencyFields(fields),
    h(ArchitectureActivityFields, {
      fields,
      activities: activities && typeof activities === 'object' ? Object.keys(activities) : [],
    }),
  );
}

function componentOverview(fields: YamlFields) {
  const { document, update } = fields;
  const kind = yamlValue(document, 'kind');
  return h(
    FormSection,
    {
      title: 'Component',
      metadata: typeof kind === 'string' && h('small', null, 'Kind · ' + kind),
    },
    h(ArchitectureTextField, {
      ...fields,
      path: 'summary',
      label: 'Summary',
      multiline: true,
      description: 'Brief description shown in the component catalog.',
    }),
    h(LongMarkdownField, {
      label: 'Purpose',
      body: String(yamlValue(document, 'purpose') ?? ''),
      edit: update && ((value: string) => update('purpose', value)),
    }),
  );
}

function componentGuidance(fields: YamlFields) {
  return h(
    FormSection,
    { title: 'Guidance' },
    h(Tabs, {
      label: 'Component guidance',
      divided: true,
      sections: guidance.map(({ title, ...section }) => ({
        title,
        content: h(ArchitectureYamlList, { ...fields, ...section, label: title }),
      })),
    }),
  );
}

const groups = [
  ['provides', 'Capabilities', 'capability'],
  ['delivers', 'Deliverables', 'deliverable'],
  ['requires', 'Requirements', 'requirement'],
  ['services', 'Services', 'service'],
  ['build', 'Build', 'build dependency'],
  ['validation', 'Validation', 'validation component'],
  ['exclusive', 'Exclusive resources', 'exclusive resource'],
] as const;

function dependencyFields(fields: YamlFields) {
  return h(
    FormSection,
    { title: 'Execution dependencies' },
    h(Tabs, {
      label: 'Component dependencies',
      divided: true,
      sections: groups.map(([key, title, entry]) => ({
        title,
        content: h(ArchitectureYamlList, {
          ...fields,
          path: ['dependencies', key],
          label: title,
          entry,
          ...(key === 'requires' && {
            textKey: 'capability',
            nested: { key: 'when', label: 'Applicable sequences', entry: 'sequence' },
          }),
        }),
      })),
    }),
  );
}
