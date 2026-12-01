import { createElement as h, useDeferredValue, useState } from 'react';
import { SearchField, SelectField } from '../../../../packages/ui/src/index.js';

type LaneOption<Value> = { value: Value; label: string };

export function useLaneFilters<Value extends string>(
  initial: Value,
  filterLabel: string,
  searchLabel: string,
  options: readonly LaneOption<Value>[],
) {
  const [filter, setFilter] = useState(initial);
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase());
  return {
    filter,
    query,
    fields: h(
      'div',
      { className: 'arc-lane-filters' },
      h(SearchField, { label: searchLabel, value: search, onChange: setSearch }),
      h(SelectField<Value>, { label: filterLabel, value: filter, onChange: setFilter, options }),
    ),
  };
}
