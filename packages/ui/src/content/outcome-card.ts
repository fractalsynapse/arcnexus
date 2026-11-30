import { createElement as h, type ReactNode } from 'react';

/** Give one typed result item a heading, state and readable supporting content. */
export function OutcomeCard({
  title,
  state,
  children,
}: {
  title: ReactNode;
  state?: string;
  children?: ReactNode;
}) {
  return h(
    'article',
    { className: 'arc-outcome-card' },
    h(
      'header',
      null,
      h('h4', null, title),
      state && h('small', { className: 'arc-outcome-card-state' }, state),
    ),
    children,
  );
}
