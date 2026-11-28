import { createElement as h, useId, type ReactNode } from 'react';

/** Give related fields a visible heading and an accessible region. */
export function FormSection({
  title,
  metadata,
  children,
}: {
  title: string;
  metadata?: ReactNode;
  children?: ReactNode;
}) {
  const heading = useId();
  return h(
    'section',
    { className: 'arc-form-section', 'aria-labelledby': heading },
    h('div', { className: 'arc-form-section-heading' }, h('h3', { id: heading }, title), metadata),
    children,
  );
}
