import { createElement as h, useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';

/** Keep controlled, wrapped text visible when either its value or available width changes. */
export function GrowingTextarea({
  className,
  value,
  ...props
}: ComponentPropsWithoutRef<'textarea'>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (ref.current) fitText(ref.current);
  }, [value]);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === field.clientWidth) return;
      width = field.clientWidth;
      fitText(field);
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, []);
  return h('textarea', {
    rows: 1,
    ...props,
    ref,
    value,
    className: ['arc-grow-textarea', className].filter(Boolean).join(' '),
  });
}

function fitText(field: HTMLTextAreaElement) {
  if (!field.clientWidth) return;
  field.style.blockSize = 'auto';
  const border = field.offsetHeight - field.clientHeight;
  field.style.blockSize = field.scrollHeight + border + 'px';
}
