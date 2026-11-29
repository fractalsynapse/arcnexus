import { createElement as h, useState, type ReactNode } from 'react';
import { Button } from '../controls/button.js';
import { useMedia } from '../hooks/use-media.js';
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
  const compact = useMedia('(max-width: 590px)');
  const current = handoffs.find(({ id }) => id === selected) ?? handoffs.at(-1);
  if (!current) return h('p', null, 'No recorded handoffs.');
  const panel = h(
    'section',
    { 'aria-label': 'Selected handoff', className: 'arc-run-flow-detail' },
    !compact && h('h3', null, current.title),
    detail(current),
  );
  return h(
    'div',
    { className: 'arc-run-flow', 'data-compact': compact || undefined },
    h(
      'ol',
      { 'aria-label': 'Recorded handoffs' },
      handoffs.map((handoff) => {
        const active = handoff.id === current.id;
        return handoffLink(handoff, active, select, compact && active ? panel : undefined);
      }),
    ),
    !compact && panel,
  );
}

function handoffLink(
  handoff: RunHandoff,
  active: boolean,
  select: (id: string) => void,
  panel: ReactNode,
) {
  return h(
    'li',
    { key: handoff.id },
    h(
      Button,
      { 'aria-pressed': active, onClick: () => select(handoff.id) },
      h('strong', null, handoff.title),
      h(
        'small',
        null,
        h(RunActor, { role: handoff.role }),
        h(LocalTime, { timestamp: handoff.timestamp }),
      ),
    ),
    panel,
  );
}
