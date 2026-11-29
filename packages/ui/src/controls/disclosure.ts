import { createElement as h, Fragment, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from './button.js';

export interface DisclosureProps {
  label: ReactNode;
  children?: ReactNode | (() => ReactNode);
  className?: string;
  defaultOpen?: boolean;
  resetOn?: string;
  collapseLabel?: string;
  variant?: 'default' | 'section';
  metadata?: ReactNode;
  group?: string;
  headerAction?: ReactNode;
}

/** Keep expensive or independently loaded content unmounted until the section opens. */
export function Disclosure(props: DisclosureProps) {
  const { label, children, collapseLabel, metadata, group, defaultOpen = false, resetOn } = props;
  const className = props.className ?? 'arc-disclosure';
  const [open, setOpen] = useState(defaultOpen);
  const header = useRef<HTMLElement>(null);
  const previous = useRef(resetOn);
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (previous.current === resetOn) return;
    previous.current = resetOn;
    setOpen(defaultOpen);
    const summary = header.current;
    const document = summary?.ownerDocument;
    if (
      !defaultOpen &&
      focused.current &&
      document &&
      (document.activeElement === document.body ||
        summary.parentElement?.contains(document.activeElement))
    )
      summary.focus();
  }, [defaultOpen, resetOn]);
  const section = props.variant === 'section';
  const close = () => {
    setOpen(false);
    header.current?.focus();
  };
  const details = h(
    'details',
    {
      className: section ? className + ' arc-disclosure-section' : className,
      name: group,
      open,
      onToggle: (event) => setOpen(event.currentTarget.hasAttribute('open')),
      onFocus: () => {
        focused.current = true;
      },
      onBlur: ({ currentTarget, relatedTarget }) => {
        if (
          relatedTarget &&
          relatedTarget !== currentTarget.ownerDocument.body &&
          !currentTarget.contains(relatedTarget)
        )
          focused.current = false;
      },
    },
    h('summary', { ref: header }, section ? sectionHeader(label, metadata, open) : label),
    open && disclosureBody({ section, children, collapseLabel, close }),
  );
  return props.headerAction
    ? h(
        'div',
        { className: 'arc-disclosure-frame' },
        details,
        h('div', { className: 'arc-disclosure-header-action' }, props.headerAction),
      )
    : details;
}

function sectionHeader(label: ReactNode, metadata: ReactNode, open: boolean) {
  return [
    h(
      'span',
      { key: 'label', className: 'arc-disclosure-label' },
      label,
      metadata && h('small', null, metadata),
    ),
    h(
      'span',
      { key: 'action', className: 'arc-disclosure-action', 'aria-hidden': true },
      open ? 'Hide' : 'Show',
    ),
  ];
}

function disclosureBody({
  section,
  children,
  collapseLabel,
  close,
}: {
  section: boolean;
  children: ReactNode | (() => ReactNode);
  collapseLabel?: string;
  close(): void;
}) {
  const content = typeof children === 'function' ? children() : children;
  const collapse = collapseLabel && h(Button, { onClick: close }, collapseLabel);
  return section
    ? h('div', { className: 'arc-disclosure-body' }, content, collapse)
    : h(Fragment, null, content, collapse);
}
