import { createElement as h } from 'react';

/** Reinforce an already labeled metric with a theme-colored proportion. */
export function MetricBar({ ratio }: { ratio: number }) {
  return h(
    'div',
    { className: 'arc-metric-bar', 'aria-hidden': true },
    h('span', { style: { inlineSize: Math.min(1, Math.max(0, ratio)) * 100 + '%' } }),
  );
}
