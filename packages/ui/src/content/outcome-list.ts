import { createElement as h, type ReactNode } from 'react';

/** Keep structured results in one ordered list of independently readable cards. */
export function OutcomeList<Item>({
  items,
  render,
}: {
  items: readonly Item[];
  render: (item: Item) => ReactNode;
}) {
  return items.length
    ? h(
        'ol',
        { className: 'arc-outcome-cards', role: 'list' },
        items.map((item, index) => h('li', { key: index }, render(item))),
      )
    : h('p', null, 'No items');
}
