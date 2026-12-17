import { parse } from 'yaml';
import type { Activity, Capture } from './catalog.js';
import { assertOperationCategory, operationID, resolveOperation } from './operation.js';
import { isReadOnlyOperation } from './tools.js';

/** Resolve the component's research archive under the captured knowledge root. */
export function researchDirectory(
  capture: { project: { knowledgeRoot?: string } },
  component: string,
) {
  return `${capture.project.knowledgeRoot ?? '.arc'}/research/${component}`;
}

/** Resolve an explicitly requested read-only model report within its captured component. */
export function requestedActivity(capture: Capture, component: string, name: string) {
  const definition = Object.hasOwn(capture.components, component) && capture.components[component];
  if (!definition) return;
  if (!(definition.activityFlow?.requested.includes(name) ?? name === 'research')) return;
  const activity = Object.hasOwn(definition.activities, name) && definition.activities[name];
  if (!activity || !activity.profile || activity.executor) return;
  const available = definition.activityFlow
    ? hasRequestedBindings(capture, component, name, activity)
    : legacyReadOnlyActivity(capture, activity);
  return available ? activity : undefined;
}

/** Preserve the old Research capability for receipts without a declared flow. */
export function canResearch(capture: Capture, component: string) {
  return Boolean(requestedActivity(capture, component, 'research'));
}

/** Read the original report mapping without requiring profile records absent from old receipts. */
function legacyReadOnlyActivity(capture: Capture, activity: Activity) {
  return activity.operations?.every((binding) => {
    const id = operationID(binding);
    const operation = Object.hasOwn(capture.operations, id) && capture.operations[id];
    return !!operation && isReadOnlyOperation(operation);
  });
}

/** Reject unavailable profiles or actual resolved operations without advertising a partial mapping. */
function hasRequestedBindings(
  capture: Capture,
  component: string,
  name: string,
  activity: Activity,
) {
  const profile =
    activity.profile && Object.hasOwn(capture.profiles, activity.profile)
      ? capture.profiles[activity.profile]
      : undefined;
  if (!profile || !activity.purpose?.trim()) return false;
  if (
    !Object.hasOwn(capture.roles, activity.role) ||
    !activity.standards.every((id) => {
      const standard = Object.hasOwn(capture.standards, id) && capture.standards[id];
      return standard && capture.source.paths.includes(standard.document);
    })
  )
    return false;
  try {
    for (const binding of activity.operations) {
      const operation = resolveOperation(capture, operationID(binding), component, name);
      assertOperationCategory(operation, profile);
      if (!isReadOnlyOperation(operation)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Derive a compact component index from the summaries committed with the reports. */
export function researchIndex(
  capture: Pick<Capture, 'source'> & Parameters<typeof researchDirectory>[0],
  component: string,
) {
  const directory = researchDirectory(capture, component);
  const reports = capture.source.paths.flatMap((path) => {
    const name = path.slice(directory.length + 1);
    if (!path.startsWith(directory + '/') || !/^[a-f0-9]{64}\.md$/.test(name)) return [];
    const entry = reportSummary(capture.source.read(path));
    return entry ? [{ path, ...entry }] : [];
  });
  reports.sort(
    (left, right) =>
      right.consulted.localeCompare(left.consulted) || left.path.localeCompare(right.path),
  );
  return { directory, total: reports.length, recent: reports };
}

/** Read only the report's index fields and skip files with malformed metadata. */
function reportSummary(markdown: string) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown)?.[1];
  if (!frontmatter) return;
  try {
    const data = parse(frontmatter) as {
      question?: unknown;
      summary?: unknown;
      consulted?: unknown;
    } | null;
    if (
      typeof data?.question === 'string' &&
      typeof data.summary === 'string' &&
      typeof data.consulted === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(data.consulted)
    )
      return {
        question: data.question,
        summary: data.summary,
        consulted: data.consulted,
      };
  } catch {
    return undefined;
  }
}

export const researchReportSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'summary', 'findings', 'sources', 'applicability', 'unresolved', 'reusable'],
  properties: {
    kind: { type: 'string', enum: ['research-report'] },
    summary: { type: 'string', description: 'Short answer to the question' },
    findings: { type: 'string', description: 'Synthesis grounded in consulted sources' },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['url', 'note'],
        properties: {
          url: { type: 'string', description: 'Public HTTP or HTTPS source URL' },
          note: { type: 'string', description: 'What this source establishes' },
        },
      },
    },
    applicability: { type: 'string', description: 'Versions or conditions for these findings' },
    unresolved: { type: 'array', items: { type: 'string' } },
    reusable: { type: 'boolean', description: 'Whether the report is worth archiving' },
  },
} as const;
