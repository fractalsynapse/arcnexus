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
export function RunActor({ role, name, label }: { role: RunRole; name?: string; label?: string }) {
  const [defaultLabel, icon] = actors[role];
  const caption = label ?? defaultLabel;
  return h(
    'span',
    { className: 'arc-run-actor', 'data-run-role': role },
    h(Icon, { name: icon }),
    name && name !== caption ? caption + ' · ' + name : caption,
  );
}
