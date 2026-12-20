import { createElement as h, useId, useState, type ReactNode } from 'react';
import { Button } from '../controls/button.js';
import { responseActivityIcon } from './response-activity-icon.js';
import { RunActor, type RunRole } from './run-actor.js';

type Response = { key: string; activity?: { key: string; name: string }; content: ReactNode };
type Activity = { key: string; name: string; id: string; responses: Response[] };

export interface ResponseGroup {
  key: string;
  name: string;
  role: RunRole;
  responses: readonly Response[];
}

/** Keep steward handoffs visible while opening one activity's recorded responses at a time. */
export function ResponseGroups({ groups }: { groups: readonly ResponseGroup[] }) {
  const id = useId();
  const [selected, select] = useState<string>();
  const total = groups.reduce((count, group) => count + group.responses.length, 0);
  return h(
    'section',
    { className: 'arc-agent-responses', 'aria-label': 'Agent outcomes' },
    h(
      'header',
      { className: 'arc-response-heading' },
      h('h3', null, 'Agent outcomes'),
      total > 0 && h('small', null, responseCount(total)),
    ),
    groups.length
      ? h(
          'ol',
          { className: 'arc-response-groups' },
          groups.map((group) => groupRow(group, id, selected, select)),
        )
      : h('p', null, 'No final responses recorded.'),
  );
}

function groupRow(
  { key, name, role, responses }: ResponseGroup,
  prefix: string,
  selected: string | undefined,
  select: (key: string | undefined) => void,
) {
  const activities = activityGroups(responses, prefix + encodeURIComponent(key));
  const active = activities.find(({ responses }) => responses.some(({ key }) => key === selected));
  return h(
    'li',
    { key },
    h(
      'div',
      { className: 'arc-response-steward' },
      h(RunActor, { role, label: name }),
      h('small', null, responseCount(responses.length)),
    ),
    h(
      'div',
      { className: 'arc-response-activities' },
      activities.map((activity) => activityButton(activity, activity === active, select)),
    ),
    activities.map((activity) => numberedResponses(activity, activity === active)),
  );
}

function activityGroups(responses: readonly Response[], prefix: string) {
  const activities = new Map<string, Activity>();
  for (const response of responses) {
    const { key, name } = response.activity ?? { key: '', name: 'Unattributed' };
    const activity = activities.get(key);
    if (activity) activity.responses.push(response);
    else
      activities.set(key, {
        key,
        name,
        id: prefix + ':' + encodeURIComponent(key),
        responses: [response],
      });
  }
  return [...activities.values()];
}

function activityButton(
  { key, name, id, responses }: Activity,
  expanded: boolean,
  select: (key: string | undefined) => void,
) {
  return h(
    Button,
    {
      key,
      className: 'arc-response-activity',
      ...{ 'data-response-activity': key },
      icon: responseActivityIcon(key),
      'aria-label': `${name}, ${responseCount(responses.length)}`,
      'aria-expanded': expanded,
      'aria-controls': id,
      onClick: () => select(expanded ? undefined : responses[0]?.key),
    },
    h('span', null, name),
    h('small', null, responses.length),
  );
}

function numberedResponses({ id, key, name, responses }: Activity, expanded: boolean) {
  return h(
    'ol',
    {
      key,
      id,
      hidden: !expanded,
      className: 'arc-response-numbers',
      'data-response-activity': key,
      'aria-label': `${name} responses`,
    },
    expanded && responses.map(({ key, content }) => h('li', { key }, content)),
  );
}

function responseCount(count: number) {
  return `${count} ${count === 1 ? 'response' : 'responses'}`;
}
