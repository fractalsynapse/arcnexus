import { useRef, useId, useEffect, useState, createElement as h } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';
import { Button } from './button.js';
import { ExpansionButton } from './expansion-button.js';

interface DialogProps {
  title: string;
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
  renderContent?(close: () => void): ReactNode;
  fullscreen?: boolean;
  expandable?: boolean;
}

/** Put all shell dialogs in the browser modal layer and return focus to their opener. */
export function Dialog(props: DialogProps) {
  const { title, open, onClose, fullscreen, expandable } = props;
  const dialog = useModalDialog(open);
  const heading = useId();
  const close = () => dialog.current?.close();
  const [expanded, expand] = useState(false);
  return h(
    'dialog',
    {
      ref: dialog,
      className: 'arc-dialog',
      'data-fullscreen': fullscreen || expanded || undefined,
      'aria-labelledby': heading,
      onClose: (event: SyntheticEvent<HTMLDialogElement>) => {
        if (event.target !== event.currentTarget) return;
        expand(false);
        onClose();
      },
    },
    h(DialogHeader, {
      title,
      heading,
      expanded,
      toggle: expandable && !fullscreen ? () => expand(!expanded) : undefined,
      close,
    }),
    open && dialogBody(props, close),
  );
}

function dialogBody({ children, renderContent }: DialogProps, close: () => void) {
  return h(
    'div',
    { className: 'arc-dialog-body' },
    renderContent ? renderContent(close) : children,
  );
}

function useModalDialog(open: boolean) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (open && !element?.open) element?.showModal();
    if (!open && element?.open) element.close();
  }, [open]);
  return dialog;
}

function DialogHeader({
  title,
  heading,
  expanded,
  toggle,
  close,
}: {
  title: string;
  heading: string;
  expanded: boolean;
  toggle?: () => void;
  close: () => void;
}) {
  return h(
    'div',
    { className: 'arc-dialog-header' },
    h('h2', { id: heading }, title),
    h(
      'div',
      { className: 'arc-dialog-actions' },
      toggle && h(ExpansionButton, { label: 'dialog', expanded, onClick: toggle }),
      h(Button, { onClick: close }, 'Close'),
    ),
  );
}
