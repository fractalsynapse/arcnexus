import { createElement as h, Fragment, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, ReactNode, RefObject, SyntheticEvent } from 'react';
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
  const { label, children, collapseLabel, metadata, group } = props;
  const className = props.className ?? 'arc-disclosure';
  const { header, close, disclosure } = useDisclosure(props);
  const section = props.variant === 'section';
  const details = h(
    'details',
    {
      className: section ? className + ' arc-disclosure-section' : className,
      name: group,
      ...disclosure,
    },
    h(
      'summary',
      { ref: header },
      section ? sectionHeader(label, metadata, disclosure.open) : label,
    ),
    disclosure.open && disclosureBody({ section, children, collapseLabel, close }),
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

function useDisclosure({ defaultOpen = false, resetOn }: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  const header = useRef<HTMLElement>(null);
  const focus = useDisclosureReset(defaultOpen, resetOn, setOpen, header);
  return {
    header,
    close: () => {
      setOpen(false);
      header.current?.focus();
    },
    disclosure: {
      open,
      onToggle: (event: SyntheticEvent<HTMLDetailsElement>) => setOpen(event.currentTarget.open),
      ...focus,
    },
  };
}

function useDisclosureReset(
  defaultOpen: boolean,
  resetOn: string | undefined,
  setOpen: (open: boolean) => void,
  header: RefObject<HTMLElement | null>,
) {
  const previous = useRef(resetOn);
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (previous.current === resetOn) return;
    previous.current = resetOn;
    setOpen(defaultOpen);
    if (!defaultOpen && focused.current) restoreSummaryFocus(header.current);
  }, [defaultOpen, header, resetOn, setOpen]);
  return {
    onFocus: () => {
      focused.current = true;
    },
    onBlur: ({ currentTarget, relatedTarget }: FocusEvent<HTMLDetailsElement>) => {
      if (
        relatedTarget &&
        relatedTarget !== currentTarget.ownerDocument.body &&
        !currentTarget.contains(relatedTarget)
      )
        focused.current = false;
    },
  };
}

function restoreSummaryFocus(summary: HTMLElement | null) {
  if (!summary) return;
  const { activeElement, body } = summary.ownerDocument;
  if (activeElement === body || summary.parentElement?.contains(activeElement)) summary.focus();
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
