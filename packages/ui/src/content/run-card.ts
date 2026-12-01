import { createElement as h, Fragment, type PropsWithChildren, type ReactNode } from 'react';
import { Disclosure, type DisclosureProps } from '../controls/disclosure.js';
import { Icon } from '../controls/icon.js';
import { RunActor, type RunRole } from './run-actor.js';
import { LocalTime } from './local-time.js';

export type RunState =
  | 'Running'
  | 'Finished'
  | 'Passed'
  | 'Returned'
  | 'Waiting'
  | 'Failed'
  | 'Interrupted'
  | 'Reviewed'
  | 'Answered';

export interface RunCardProps extends Pick<
  DisclosureProps,
  'defaultOpen' | 'open' | 'onOpenChange' | 'resetOn'
> {
  title?: string;
  role: RunRole;
  roleLabel?: string;
  name?: string;
  timestamp?: string | null;
  state?: RunState;
  details?: ReactNode;
}

/** Present a compact activity with optional nested work and observed state. */
export function RunCard(props: PropsWithChildren<RunCardProps>) {
  const { role, defaultOpen, open, onOpenChange, resetOn, children } = props;
  const label = cardLabel(props);
  return h(
    'article',
    { className: 'arc-run-card', 'data-run-role': role },
    children
      ? h(
          Disclosure,
          {
            label: h(Fragment, null, h(Icon, { name: 'down' }), label),
            defaultOpen,
            open,
            onOpenChange,
            resetOn,
          },
          children,
        )
      : label,
  );
}

function cardLabel({ title, role, roleLabel, name, timestamp, state, details }: RunCardProps) {
  return h(
    'span',
    { className: 'arc-run-card-label' },
    h(
      'span',
      null,
      title && h('strong', null, title),
      h(
        'span',
        { className: 'arc-run-card-meta' },
        h(RunActor, { role, name, label: roleLabel }),
        h(LocalTime, { timestamp }),
        details,
      ),
    ),
    state && h('small', { className: 'arc-run-state', 'data-run-state': state }, state),
  );
}
