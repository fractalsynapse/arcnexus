import { createElement as h, type ComponentType } from 'react';
import { LiveConnectionNotice, TimeRange } from '../../../../packages/ui/src/index.js';
import { ActiveProject } from './active-project.js';
import { ReceiptRetry } from './receipt-retry.js';
import { useExecution } from './execution-scope.js';

/** Place run metadata and actions together beside the workspace title. */
export function ExecutionHeadingContext({ controls }: { controls?: ComponentType }) {
  return h(
    'div',
    { className: 'arc-platform-inline' },
    h(ExecutionRecording),
    controls && h(controls),
    h(ReceiptRetry),
  );
}

function ExecutionRecording() {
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
