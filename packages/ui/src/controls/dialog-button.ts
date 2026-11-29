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
  children: ReactNode;
  fullscreen?: boolean;
  expandable?: boolean;
  onOpenChange?(open: boolean): void;
} & (
  | { icon: IconName; label?: never; hint?: never; className?: never; buttonIcon?: never }
  | { icon?: never; label: string; hint?: string; className?: string; buttonIcon?: IconName }
);

/** Open a shared dialog with the frame theme and return focus to its trigger. */
export function DialogButton(props: DialogButtonProps) {
  const { hint, children, onOpenChange } = props;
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
    frame && createPortal(h(Dialog, { ...props, open: true, onClose: close }, children), frame),
  );
}

function dialogTrigger(
  {
    icon,
    title,
    label,
    className,
    buttonIcon,
  }: Pick<DialogButtonProps, 'icon' | 'title' | 'label' | 'className' | 'buttonIcon'>,
  action: {
    ref: Ref<HTMLButtonElement>;
    'aria-haspopup': 'dialog';
    onClick(event: MouseEvent<HTMLButtonElement>): void;
  },
) {
  return icon !== undefined
    ? h(IconButton, { ...action, icon, label: title })
    : h(
        Button,
        { ...action, className, icon: buttonIcon, 'aria-label': label + ' · ' + title },
        label,
      );
}
