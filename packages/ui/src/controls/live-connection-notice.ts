import { createElement as h } from 'react';
import { Tooltip } from './tooltip.js';

/** Indicate an interrupted subscription without presenting an action. */
export function LiveConnectionNotice({ label }: { label: string }) {
  return h(
    'span',
    { role: 'status', 'aria-label': label, className: 'arc-live-connection' },
    h(
      Tooltip,
      { label, focusAnchor: true },
      h('span', { 'aria-hidden': true, className: 'arc-live-connection-dot' }),
    ),
  );
}
