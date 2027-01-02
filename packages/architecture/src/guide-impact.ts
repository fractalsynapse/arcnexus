import type { ActivityAuthority } from './authority.js';
import { diffLines } from 'diff';
import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import { captureProject, type Capture } from './catalog.js';
import { guideChanges } from './compact-proposal.js';
import { proposalFiles } from './decode-proposal.js';
import { overlay } from './proposal-catalog.js';
import type { bindingSelection } from './repository-selection.js';
import { inspect } from './activity-preview.js';
import { validateCapture } from './validation.js';

/** Inspect the actual activity flow and distinguish missing grants from missing definitions. */
export function bindings(capture: Capture, query: z.output<typeof bindingSelection>) {
  return Object.values(capture.components).flatMap(
    ({ id: component, activities, activityFlow: flow }) => {
      if (query.component && component !== query.component) return [];
      const paths = namedSequences(flow);
      return Object.entries(activities)
        .filter(([id]) => !query.activity || id === query.activity)
        .map(([activity, v]) => {
          const host = capture.inspectVerification(component, activity).grants;
          const selection = v.executor ? host : capture.inspect(component, activity).grants;
          const grants = selection?.shell.commands ?? [];
          return {
            component,
            activity,
            role: v.role,
            profile: v.profile,
            conversation: v.conversation,
            grants,
            missing: query.commands?.filter((id) => !grants.includes(id)),
            verification: host?.shell.verification ?? [],
            diagnostics: selection?.shell.diagnostics,
            resources: selection?.resources ?? [],
            standards: v.standards,
            sequences: Object.keys(paths).filter((key) => paths[key]?.includes(activity)),
            terminal: flow?.reflection === activity,
          };
        });
    },
  );
}

function passages(before: string, after: string) {
  return diffLines(before, after).flatMap<{ added?: string; removed?: string }>(
    ({ added, removed, value }) =>
      added ? [{ added: value }] : removed ? [{ removed: value }] : [],
  );
}

export function affectedActivities<T extends Capture | ActivityAuthority>(
  capture: T,
  next: T,
  inspect: (authority: T, component: string, activity: string) => Activation,
) {
  const affected: Record<string, unknown> = {},
    changes: unknown[] = [];
  const indexes = new Map<string, number>();
  for (const component of Object.keys({ ...capture.components, ...next.components })) {
    const activities = {
      ...capture.components[component]?.activities,
      ...next.components[component]?.activities,
    };
    for (const activity of Object.keys(activities)) {
      const before = inspect(capture, component, activity),
        after = inspect(next, component, activity);
      if (isDeepStrictEqual(before, after)) continue;
      const guidance = passages(before?.input ?? '', after?.input ?? '');
      const delta = {
        guidance,
        removedGuidance: reviewRemoved(guidance, after?.input ?? ''),
        ...bindingDelta(before, after),
      };
      const key = JSON.stringify(delta);
      if (!indexes.has(key)) indexes.set(key, changes.push(delta) - 1);
      affected[component + '/' + activity] = indexes.get(key);
    }
  }
  return { affected, changes };
}

type Activation =
  | {
      input: string;
      options: unknown;
      grants: unknown;
      checks: unknown;
      flow: unknown;
      dependencies?: unknown;
    }
  | undefined;
function bindingDelta(before: Activation, after: Activation) {
  return Object.fromEntries(
    (['grants', 'checks', 'flow', 'dependencies', 'options'] as const).flatMap((field) =>
      isDeepStrictEqual(before?.[field], after?.[field])
        ? []
        : [[field, { before: before?.[field], after: after?.[field] }]],
    ),
  );
}

/** Compare the ordinary captured activation against a validated, disposable overlay. */
export function impact(capture: Capture, edits: { path: string; before: string; after: string }[]) {
  const files = proposalFiles(
    capture,
    { baseline: capture.source.revision, changes: guideChanges(edits) },
    capture,
  );
  const next = captureProject(overlay(capture, files));
  validateCapture(next);
  return {
    ...affectedActivities(capture, next, inspect),
    files: files.map(({ path, before, content }) => ({
      path,
      passages: passages(before ?? '', content ?? ''),
    })),
    contracts: next.contracts
      .filter((c) => c.stage === 'locked')
      .map(({ id, file, owner }) => ({ id, file, owner })),
  };
}

function namedSequences(
  flow: Capture['components'][string]['activityFlow'],
): Record<string, string[]> {
  return {
    default: flow.sequence,
    ...Object.fromEntries(
      Object.entries(flow?.sequences ?? {}).map(([key, v]) => [key, v.sequence]),
    ),
  };
}

/** Locate literal evidence in this consumer's complete replacement input. Scope and meaning still need review. */
function reviewRemoved(changes: ReturnType<typeof passages>, input: string) {
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
  const lines = input.split('\n');
  const removed = new Set<string>();
  for (const { removed: value } of changes) {
    if (!value) continue;
    for (const { segment } of sentences.segment(value)) {
      const text = segment.trim().replace(/^-\s+/, '');
      if (text) removed.add(text);
    }
  }
  return [...removed].map((text) => ({
    text,
    matchingLines: lines.flatMap((line, i) => (line.includes(text) ? [i + 1] : [])),
  }));
}
