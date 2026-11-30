import { createElement as h } from 'react';
import { Icon, type IconName } from '../controls/icon.js';

export interface EvidenceItem {
  label: string;
  state: 'pending' | 'active' | 'passed' | 'failed';
  detail: string;
}

const glyphs: Record<EvidenceItem['state'], IconName> = {
  pending: 'circle',
  active: 'circle',
  passed: 'check',
  failed: 'close',
};

/** Keep every recorded stage visible, with a text description alongside its status icon. */
export function RunEvidence({ items }: { items: readonly EvidenceItem[] }) {
  return h(
    'ul',
    { className: 'arc-run-evidence', 'aria-label': 'Verification evidence' },
    items.map(({ label, state, detail }) =>
      h(
        'li',
        { key: label, 'data-evidence-state': state },
        h('span', { className: 'arc-evidence-icon' }, h(Icon, { name: glyphs[state] })),
        h('span', { className: 'arc-evidence-label' }, label),
        h('small', null, detail),
      ),
    ),
  );
}
