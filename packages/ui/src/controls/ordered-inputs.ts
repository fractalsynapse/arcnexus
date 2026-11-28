import { createElement as h, useEffect, useId, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { SortableLists } from './sortable-lists.js';
import { SortHandle } from './sort-handle.js';
import { Button } from './button.js';
import { IconButton } from './icon-button.js';
import './sortable.css';

/** Give ordered form values the same drag and keyboard behavior as page settings. */
interface OrderedProps<T> {
  label: string;
  values: readonly T[];
  move?(from: number, to: number): void;
  remove?(index: number): void;
  add?: { label: string; action(): void };
  render(value: T, index: number): ReactNode;
}

export function OrderedInputs<T>({ label, values, move, remove, add, render }: OrderedProps<T>) {
  const root = useOrderedFields(move);
  const list = useId();
  return h(
    'div',
    { ref: root },
    h(
      'ol',
      {
        'aria-label': label,
        className: 'arc-sort-list arc-ordered-fields',
        'data-sortable-list': move ? list : undefined,
        'data-movable': move ? '' : undefined,
        'data-removable': remove ? '' : undefined,
      },
      values.map((value, index) => inputRow(label, index, render(value, index), !!move, remove)),
    ),
    add && h(Button, { icon: 'add', onClick: add.action }, add.label),
    move && h('span', { className: 'arc-sr', role: 'status', 'data-sort-status': '' }),
  );
}

function inputRow(
  label: string,
  index: number,
  content: ReactNode,
  movable: boolean,
  remove?: (index: number) => void,
) {
  const name = label + ' item ' + (index + 1);
  return h(
    'li',
    { key: index, 'data-sort-row': movable ? '' : undefined },
    movable && h(SortHandle, { label: name }),
    content,
    remove &&
      h(IconButton, { icon: 'close', label: 'Remove ' + name, onClick: () => remove(index) }),
  );
}

function useOrderedFields(move?: (from: number, to: number) => void) {
  const root = useRef<HTMLDivElement>(null);
  const binding = useRef(move);
  const enabled = !!move;
  useEffect(() => {
    binding.current = move;
  }, [move]);
  useEffect(() => {
    if (!enabled || !root.current) return;
    const sorter = new SortableLists(root.current!, (_list, from, to) => {
      flushSync(() => binding.current?.(from, to));
    });
    return () => sorter.dispose();
  }, [enabled]);
  return root;
}
