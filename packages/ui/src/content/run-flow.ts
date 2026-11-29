import { createElement as h, useState, type ReactNode } from 'react';
import { Button } from '../controls/button.js';
import { RunActor, type RunRole } from './run-actor.js';
import { LocalTime } from './local-time.js';

export interface RunHandoff {
  id: string;
  title: string;
  role: RunRole;
  timestamp?: string | null;
}

interface FlowProps {
  handoffs: readonly RunHandoff[];
  detail(handoff: RunHandoff): ReactNode;
}

/** Let a reader follow the recorded handoffs and inspect their related activity. */
export function RunFlow({ handoffs, detail }: FlowProps) {
  const [selected, select] = useState<string>();
  const current = handoffs.find(({ id }) => id === selected) ?? handoffs.at(-1);
  if (!current) return h('p', null, 'No recorded handoffs.');
  return h(
    'div',
    { className: 'arc-run-flow' },
    h(
      'ol',
      { 'aria-label': 'Recorded handoffs' },
      handoffs.map((handoff) => handoffLink(handoff, current.id, select)),
    ),
    h(
      'section',
      { 'aria-label': 'Selected handoff', className: 'arc-run-flow-detail' },
      h('h3', null, current.title),
      detail(current),
    ),
  );
}

function handoffLink(handoff: RunHandoff, current: string, select: (id: string) => void) {
  return h(
    'li',
    { key: handoff.id },
    h(
      Button,
      { 'aria-pressed': current === handoff.id, onClick: () => select(handoff.id) },
      h('strong', null, handoff.title),
      h(
        'small',
        null,
        h(RunActor, { role: handoff.role }),
        h(LocalTime, { timestamp: handoff.timestamp }),
      ),
    ),
  );
}
