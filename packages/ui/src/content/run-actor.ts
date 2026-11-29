import { createElement as h } from 'react';
import { Icon, type IconName } from '../controls/icon.js';

const actors = {
  host: ['Host', 'host'],
  director: ['Director', 'route'],
  steward: ['Steward', 'steward'],
  reviewer: ['Reviewer', 'review'],
  human: ['Human', 'person'],
} as const satisfies Record<string, readonly [string, IconName]>;

export type RunRole = keyof typeof actors;

/** Distinguish workflow roles through labels, icons and theme-aware color. */
export function RunActor({ role, name }: { role: RunRole; name?: string }) {
  const [label, icon] = actors[role];
  return h(
    'span',
    { className: 'arc-run-actor', 'data-run-role': role },
    h(Icon, { name: icon }),
    name && name !== label ? label + ' · ' + name : label,
  );
}
