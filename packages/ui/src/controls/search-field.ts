import { createElement as h } from 'react';

/** Keep workspace search fields on the same labeled input and theme. */
export function SearchField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  placeholder?: string;
}) {
  return h(
    'label',
    { className: 'arc-field' },
    label,
    h('input', {
      type: 'search',
      value,
      placeholder,
      onChange: (event) => onChange(event.currentTarget.value),
    }),
  );
}
