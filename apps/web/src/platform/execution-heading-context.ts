import { createElement as h } from 'react';
import { LiveConnectionNotice, TimeRange } from '../../../../packages/ui/src/index.js';
import { ActiveProject } from './active-project.js';
import { useExecution } from './execution-scope.js';

/** Give the selected execution its recording time beside the workspace title. */
export function ExecutionHeadingContext() {
  const { recorded, updates, active, command, source, location } = useExecution();
  return h(
    'span',
    { className: 'arc-platform-inline', role: 'status' },
    h(ActiveProject),
    h(TimeRange, { start: recorded?.startedAt, end: active ? undefined : recorded?.updatedAt }),
    active &&
      h(
        'span',
        null,
        source.command(command, location) && command.status === 'Waiting'
          ? 'Awaiting review'
          : 'Active',
      ),
    active &&
      updates.disconnected &&
      h(LiveConnectionNotice, { label: 'Live run updates disconnected' }),
  );
}
