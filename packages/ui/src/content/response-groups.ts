import { createElement as h, type ReactNode } from 'react';
import { RunActor, type RunRole } from './run-actor.js';

export interface ResponseGroup {
  key: string;
  name: string;
  role: RunRole;
  responses: readonly { key: string; content: ReactNode }[];
}

/** Display contiguous agent groups without changing the order of the response controls. */
export function ResponseGroups({ groups }: { groups: readonly ResponseGroup[] }) {
  return h(
    'section',
    { className: 'arc-agent-responses', 'aria-label': 'Agent outcomes' },
    h('h3', null, 'Agent outcomes'),
    groups.length
      ? h('ol', { className: 'arc-response-groups' }, groups.map(groupRow))
      : h('p', null, 'No final responses recorded.'),
  );
}

function groupRow({ key, name, role, responses }: ResponseGroup) {
  return h(
    'li',
    { key },
    h(RunActor, { role, label: name }),
    h(
      'ol',
      { className: 'arc-response-numbers' },
      responses.map(({ key, content }) => h('li', { key }, content)),
    ),
  );
}
