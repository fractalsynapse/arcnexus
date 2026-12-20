import { createElement as h, Fragment, useRef, useState } from 'react';
import type { MouseEvent, ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from './dialog.js';
import { Button } from './button.js';
import { IconButton } from './icon-button.js';
import { Tooltip } from './tooltip.js';
import type { IconName } from './icon.js';

export type DialogButtonProps = {
  title: string;
  fullscreen?: boolean;
  expandable?: boolean;
  onOpenChange?(open: boolean): void;
} & (
  | { children: ReactNode; renderContent?: never }
  | { children?: never; renderContent(close: () => void): ReactNode }
) &
  (
    | {
        icon: IconName;
        label?: never;
        hint?: never;
        className?: never;
        buttonIcon?: never;
        accessibleLabel?: never;
      }
    | {
        icon?: never;
        label: string;
        hint?: string;
        className?: string;
        buttonIcon?: IconName;
        accessibleLabel?: string;
      }
  );

/** Open a shared dialog with the frame theme and return focus to its trigger. */
export function DialogButton(props: DialogButtonProps) {
  const { hint, onOpenChange } = props;
  const trigger = useRef<HTMLButtonElement>(null);
  const [frame, setFrame] = useState<Element | null>(null);
  const close = () => {
    setFrame(null);
    onOpenChange?.(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const action = {
    ref: trigger,
    'aria-haspopup': 'dialog' as const,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      const root = event.currentTarget.closest('.arc-app');
      if (root) {
        setFrame(root);
        onOpenChange?.(true);
      }
    },
  };
  const button = dialogTrigger(props, action);
  return h(
    Fragment,
    null,
    hint ? h(Tooltip, { label: hint }, button) : button,
    frame && dialogPortal(props, frame, close),
  );
}

function dialogPortal(props: DialogButtonProps, frame: Element, close: () => void) {
  const { title, fullscreen, expandable, renderContent, children } = props;
  return createPortal(
    h(
      Dialog,
      { title, fullscreen, expandable, renderContent, open: true, onClose: close },
      children,
    ),
    frame,
  );
}

function dialogTrigger(
  props: DialogButtonProps,
  action: {
    ref: Ref<HTMLButtonElement>;
    'aria-haspopup': 'dialog';
    onClick(event: MouseEvent<HTMLButtonElement>): void;
  },
) {
  if (props.icon !== undefined)
    return h(IconButton, { ...action, icon: props.icon, label: props.title });
  const { title, label, className, buttonIcon, accessibleLabel } = props;
  return h(
    Button,
    {
      ...action,
      className,
      icon: buttonIcon,
      'aria-label': accessibleLabel ?? label + ' · ' + title,
    },
    label,
  );
}
