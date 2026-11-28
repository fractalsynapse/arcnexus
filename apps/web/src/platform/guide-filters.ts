import { Fragment, createElement as h } from 'react';
import { CheckboxField, SelectField, TopicPicker } from '../../../../packages/ui/src/index.js';
import { guideType, type FileFamily } from './guide.js';

export interface GuideFilter {
  kind: FileFamily;
  order: 'priority' | 'updated' | 'name';
  search: string;
  topics: string[];
  changed: boolean;
}

interface FilterProps {
  filter: GuideFilter;
  families: readonly FileFamily[];
  topics: string[];
  update: (filter: GuideFilter) => void;
}

/** Apply additional filters without coupling the explorer to its data source. */
export function GuideFilters({ filter, topics, update, families }: FilterProps) {
  return h(
    'div',
    { className: 'arc-guide-filters' },
    h(GuideSelects, { filter, update, families }),
    h(
      'label',
      { className: 'arc-guide-search' },
      'Search',
      h('input', {
        type: 'search',
        value: filter.search,
        placeholder: 'Search file name and content',
        onChange: (event) => update({ ...filter, search: event.currentTarget.value }),
      }),
    ),
    h(TopicPicker, {
      options: topics,
      selected: filter.topics,
      change: (topics) => update({ ...filter, topics }),
    }),
    h(CheckboxField, {
      label: 'Changed only',
      checked: filter.changed,
      onChange: (changed) => update({ ...filter, changed }),
    }),
  );
}

function GuideSelects({ filter, update, families }: Omit<FilterProps, 'topics'>) {
  return h(
    Fragment,
    null,
    h(SelectField<FileFamily>, {
      label: 'File type',
      value: filter.kind,
      options: families.map((value) => ({ value, label: guideType(value, true) })),
      onChange: (kind) => update({ ...filter, kind, topics: [] }),
    }),
    h(SelectField<GuideFilter['order']>, {
      label: 'Sort by',
      value: filter.order,
      options: [
        { value: 'priority', label: 'Priority' },
        { value: 'updated', label: 'Last updated' },
        { value: 'name', label: 'Name' },
      ],
      onChange: (order) => update({ ...filter, order }),
    }),
  );
}
