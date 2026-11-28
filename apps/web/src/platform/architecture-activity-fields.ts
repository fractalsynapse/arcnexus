import { createElement as h, useId } from 'react';
import { Disclosure, FormSection } from '../../../../packages/ui/src/index.js';
import { ArchitectureActivityEditor } from './architecture-activity-editor.js';
import { displayName } from './display-name.js';
import { yamlValue, type YamlFields } from './architecture-yaml-patch.js';

/** Give existing activities room to display their identity while editing only one at a time. */
export function ArchitectureActivityFields({
  fields,
  activities,
}: {
  fields: YamlFields;
  activities: string[];
}) {
  const group = useId();
  return h(FormSection, {
    title: 'Activities',
    children: activities.length
      ? activities.map((activity) => activitySection(fields, activity, group))
      : h(
          'p',
          { className: 'arc-form-hint' },
          fields.update
            ? 'No activities yet. Use Raw to add an activity.'
            : 'No activities recorded.',
        ),
  });
}

function activitySection(fields: YamlFields, activity: string, group: string) {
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
    children: () => h(ArchitectureActivityEditor, { fields, path, host, label }),
  });
}
