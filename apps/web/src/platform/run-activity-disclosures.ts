import { useState } from 'react';
import type { DisclosureProps } from '../../../../packages/ui/src/index.js';
import type { RunActivity } from './run-activities.js';
import type { RunViewScope } from './run-event-log.js';

type Choice = { open: boolean; phase: string };
type DisclosureState = Pick<DisclosureProps, 'defaultOpen' | 'open' | 'onOpenChange' | 'resetOn'>;

export type ActivityDisclosures = {
  choices: ReadonlyMap<string, Choice>;
  choose(id: string, choice: Choice): void;
};

/** Keep reader overrides separate from the status projected on each event. */
export function useActivityDisclosures(follow?: boolean): ActivityDisclosures | undefined {
  const [choices, update] = useState<ReadonlyMap<string, Choice>>(() => new Map());
  if (!follow) return;
  return {
    choices,
    choose: (id, choice) => update((previous) => new Map(previous).set(id, choice)),
  };
}

/** Recompute automatic expansion, preserving a reader's open sections and their ancestors. */
export function activityDisclosure(
  scope: RunViewScope,
  rows: readonly RunActivity[],
  reader: ActivityDisclosures | undefined,
  id: string,
  childOpen?: boolean,
): DisclosureState {
  const active = rows.filter(({ state }) => state === 'Running' || state === 'Waiting');
  if (!reader) return { defaultOpen: active.length > 0 };
  const phase = scope.active ? active.map(({ id }) => id).join(',') : '';
  const choice = reader.choices.get(id);
  const defaultOpen = childOpen ?? Boolean(phase);
  const open = choice?.open || (choice?.phase !== phase && defaultOpen);
  return {
    defaultOpen: open,
    open,
    resetOn: open ? 'open' : 'closed',
    onOpenChange: (next) => reader.choose(id, { open: next, phase }),
  };
}
