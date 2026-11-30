import { createElement as h, type ReactNode } from 'react';
import { Tabs } from '../controls/tabs.js';

/** Keep the two views of a comparable file together through the shared tab control. */
export function FileViewTabs({
  content,
  diff,
  contentFirst,
  divided,
}: {
  content: ReactNode;
  diff: ReactNode;
  contentFirst?: boolean;
  divided?: boolean;
}) {
  const sections = [
    { title: 'Diff', content: diff },
    { title: 'Content', content },
  ];
  return h(Tabs, {
    label: 'File view',
    sections: contentFirst ? sections.reverse() : sections,
    divided,
  });
}
