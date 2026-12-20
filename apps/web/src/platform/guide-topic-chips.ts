import { createElement as h } from 'react';

/** Use the same topic readout in the tree and on a selected file. */
export function GuideTopicChips({ topics = [] }: { topics?: readonly string[] }) {
  return h(
    'span',
    { className: 'arc-guide-topics' },
    topics.map((topic) => h('small', { key: topic }, topic)),
  );
}
