import { createElement as h, Fragment, useId, type ReactNode } from 'react';
import {
  Disclosure,
  FormSection,
  OrderedInputs,
  SelectField,
} from '../../../../packages/ui/src/index.js';
import {
  componentActivityFlow,
  type ComponentActivityFlow,
} from '../../../../packages/architecture/src/browser.js';
import { ArchitectureActivityEditor } from './architecture-activity-editor.js';
import { ArchitectureYamlList } from './architecture-yaml-list.js';
import { ArchitectureTextField } from './architecture-text-field.js';
import {
  changeActivityParticipation,
  type ActivityParticipation,
} from './architecture-activity-flow.js';
import { displayName } from './display-name.js';
import { yamlValue, type YamlFields } from './architecture-yaml-patch.js';

const sections = [
  {
    value: 'sequence',
    label: 'Milestone sequence',
    description: 'Run these activities in order for each new engineering assignment.',
  },
  {
    value: 'requested',
    label: 'Requested activities',
    description: 'Make these activities available for authorized requests.',
  },
  {
    value: 'reflection',
    label: 'Reflection',
    description: 'Reflect on the recorded work after the component contribution concludes.',
  },
  {
    value: 'project',
    label: 'Project-selected activities',
    description: 'Use these activities through explicit project actor bindings.',
  },
] as const satisfies readonly {
  value: ActivityParticipation;
  label: string;
  description: string;
}[];

const emptyFlow: ComponentActivityFlow = { sequence: [], requested: [] };
type ActivitySection = (id: string, participation?: ActivityParticipation) => ReactNode;

/** Show each activity under its authored participation with the shared form and sorter. */
export function ArchitectureActivityFields({
  fields,
  activities,
}: {
  fields: YamlFields;
  activities: string[];
}) {
  const group = useId();
  const read = componentActivityFlow.safeParse(yamlValue(fields.document, 'activityFlow'));
  const section: ActivitySection = (id, participation) =>
    activities.includes(id)
      ? activitySection(fields, id, group, participation)
      : h('p', { key: id, className: 'arc-form-hint' }, 'Unknown activity ', h('code', null, id));
  const flow = read.success
    ? read.data
    : !fields.document.has('activityFlow') && fields.update && emptyFlow;
  return h(FormSection, {
    title: 'Activities',
    children: flow
      ? [...namedActivities(fields, flow), ...flowSections(fields, activities, flow, section)]
      : recordedActivities(fields, activities, section),
  });
}

function flowSections(
  { editList }: YamlFields,
  activities: string[],
  flow: ComponentActivityFlow,
  render: ActivitySection,
) {
  const reflection = flow.reflection ? [flow.reflection] : [];
  const assigned = new Set([...flow.sequence, ...flow.requested, ...reflection]);
  const lists = { ...flow, reflection, project: activities.filter((id) => !assigned.has(id)) };
  return sections.map(({ value, label, description }) =>
    h(FormSection, {
      key: value,
      title: label,
      children: h(
        'div',
        { className: 'arc-platform-stack' },
        hint(description),
        h(OrderedInputs<string>, {
          label,
          values: lists[value],
          move:
            value === 'sequence' && editList
              ? (from, to) => editList(['activityFlow', value], { from, to })
              : undefined,
          render: (activity) => render(activity, value),
        }),
      ),
    }),
  );
}

function recordedActivities(fields: YamlFields, activities: string[], render: ActivitySection) {
  return [
    hint(
      fields.document.has('activityFlow')
        ? 'Correct activity flow in Raw to edit participation.'
        : 'This revision does not record activity participation.',
      'recorded-flow',
    ),
    ...activities.map((activity) => render(activity)),
  ];
}

function hint(text: string, key?: string) {
  return h('p', { key, className: 'arc-form-hint' }, text);
}

function activitySection(
  fields: YamlFields,
  activity: string,
  group: string,
  participation?: ActivityParticipation,
) {
  const path = ['activities', activity];
  const role = yamlValue(fields.document, [...path, 'role']);
  const host = yamlValue(fields.document, [...path, 'executor']) === 'host';
  const profile = host ? 'Host' : yamlValue(fields.document, [...path, 'profile']);
  const label = displayName(activity);
  return h(Disclosure, {
    key: activity,
    label,
    metadata: [typeof role === 'string' && role, typeof profile === 'string' && profile]
      .filter(Boolean)
      .join(' · '),
    group,
    variant: 'section',
    collapseLabel: 'Hide ' + label,
    children: () => activityDetails(fields, activity, host, participation),
  });
}

function activityDetails(
  fields: YamlFields,
  activity: string,
  host: boolean,
  participation?: ActivityParticipation,
) {
  const path = ['activities', activity];
  return h(
    Fragment,
    null,
    participation && participationField(fields, activity, participation),
    participation === 'requested' &&
      h(ArchitectureTextField, {
        ...fields,
        path: [...path, 'purpose'],
        label: 'Purpose of requested activity',
        multiline: true,
        description: 'Describe the decision this activity informs and the evidence it returns.',
      }),
    h(ArchitectureActivityEditor, { fields, path, host, label: displayName(activity) }),
  );
}

function participationField(
  { document, update }: YamlFields,
  activity: string,
  value: ActivityParticipation,
) {
  if (!update) return;
  return h(SelectField<ActivityParticipation>, {
    label: 'Participation',
    value,
    options: sections,
    onChange: (target) =>
      update('activityFlow', changeActivityParticipation(document, activity, target)),
  });
}

/** Edit references without duplicating activity definitions or clearing their authority. */
function namedActivities(fields: YamlFields, flow: ComponentActivityFlow) {
  const path = ['activityFlow'];
  return [
    includedSequences(fields),
    ...Object.entries(flow.sequences ?? {}).map(([id, entry]) => {
      const key = [...path, 'sequences', id];
      const title = displayName(id);
      return h(
        FormSection,
        { key: id, title: title + ' sequence' },
        h(ArchitectureTextField, {
          ...fields,
          path: [...key, 'purpose'],
          label: title + ' purpose',
          multiline: true,
        }),
        h(ArchitectureYamlList, {
          ...fields,
          path: [...key, 'sequence'],
          entry: 'activity reference',
          label: title + ' activities',
        }),
        entry.regression && hint('Behavioral regression required.'),
        entry.contractOnly && hint('Reserved for a contract amendment.'),
      );
    }),
  ];
}

function includedSequences(fields: YamlFields) {
  return h(
    FormSection,
    { key: 'included', title: 'Project sequences' },
    h(ArchitectureYamlList, {
      ...fields,
      path: ['activityFlow', 'include'],
      entry: 'project sequence',
      label: 'Included sequences',
    }),
  );
}
