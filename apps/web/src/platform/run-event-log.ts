import { createElement as h, type PropsWithChildren } from 'react';
import type { CommandBinding, CommandState } from '../../../../packages/ui/src/index.js';
import { useTimelineTail } from './timeline-tail.js';

export interface RunViewScope {
  label: string;
  execution?: string;
  command?: CommandState;
  binding: Pick<CommandBinding, 'answer'>;
  active: boolean;
  followActiveActivities?: boolean;
  path?: string;
  sequence?: string;
}

/** Keep both event log views on the same accessible, live-following surface. */
export function RunEventLog({ scope, children }: PropsWithChildren<{ scope: RunViewScope }>) {
  const tail = useTimelineTail(scope.path, scope.active, scope.sequence);
  return h(
    'div',
    { role: 'log', 'aria-label': scope.label, className: 'arc-plan-timeline', ...tail },
    children,
  );
}
