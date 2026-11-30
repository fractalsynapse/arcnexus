import { createElement as h } from 'react';
import { LiveConnectionNotice, TimeRange } from '../../../../packages/ui/src/index.js';
import { ActiveProject } from './active-project.js';
import { useExecution } from './execution-scope.js';

/** Give the selected execution its recording time beside the workspace title. */
export function ExecutionHeadingContext() {
  const { recorded, updates, active, live, missing } = useExecution();
  return h(
    'span',
    { className: 'arc-platform-inline', role: 'status' },
    h(ActiveProject),
    missing && h('span', null, 'The selected run is unavailable.'),
    h(TimeRange, { start: recorded?.startedAt, end: active ? undefined : recorded?.updatedAt }),
    active &&
      h(
        'span',
        null,
        live?.status !== 'Waiting'
          ? 'Active'
          : live.gate?.review
            ? 'Awaiting review'
            : 'Awaiting answer',
      ),
    active &&
      updates.disconnected &&
      h(LiveConnectionNotice, { label: 'Live run updates disconnected' }),
  );
}
