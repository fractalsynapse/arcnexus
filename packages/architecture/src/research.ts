import { z } from 'zod';
import { parse } from 'yaml';
import type { Capture } from './catalog.js';
/** Resolve the component's research archive under the captured knowledge root. */
export function researchDirectory(
  capture: { project: { knowledgeRoot?: string } },
  component: string,
) {
  return `${capture.project.knowledgeRoot ?? '.arc'}/research/${component}`;
}

/** Resolve an explicitly requested read-only model report within its captured component. */
export function requestedActivity(capture: Capture, component: string, name: string) {
  const owner = capture.components[component];
  if (owner?.activityFlow.requested.includes(name)) return capture.inspect(component, name).entry;
}

export function canResearch(capture: Capture, component: string) {
  return Boolean(requestedActivity(capture, component, 'research'));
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
    if (!entry) return [];
    const historical =
      entry.revision === undefined ||
      (capture.source.revision !== undefined && entry.revision !== capture.source.revision);
    return [{ path, ...entry, ...(historical && { historical: true as const }) }];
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
      revision?: unknown;
    } | null;
    if (
      typeof data?.question === 'string' &&
      typeof data.summary === 'string' &&
      typeof data.consulted === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(data.consulted)
    ) {
      const revision =
        typeof data.revision === 'string' && data.revision.trim() ? data.revision : undefined;
      return {
        question: data.question,
        summary: data.summary,
        consulted: data.consulted,
        ...(revision && { revision }),
      };
    }
  } catch {
    return undefined;
  }
}

/** Render retained reports without presenting an earlier revision's stale question as current instruction. */
export function researchInbox<T extends ReturnType<typeof researchIndex>>(index: T) {
  const historical = index.recent.some(({ historical }) => historical);
  return {
    historical,
    index: {
      ...index,
      recent: index.recent.map(({ question, historical: marker, ...report }) =>
        marker ? { ...report, historical: marker } : { question, ...report },
      ),
    },
  };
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
      description:
        'Cite local files and internal records in findings. Use an empty array here when no public URLs were consulted.',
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

/** Host-selected obligations refer only to evidence already available to the activity. */
export interface ResearchStage {
  id: string;
  question: string;
  evidence: readonly string[];
}

/** Use the same closed set of stages for the output schema and independent Host decoding. */
export function researchLifecycle(stages: readonly ResearchStage[]) {
  const ids = new Set<string>();
  const text = z.string().refine((s) => Boolean(s.trim()), 'Expected meaningful text');
  const entries = stages.map(({ id, question, evidence }) => {
    if (
      !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id) ||
      id in Object.prototype ||
      ids.has(id) ||
      !question.trim() ||
      !evidence.length ||
      evidence.some((ref) => !ref.trim())
    )
      throw new Error('Invalid or duplicate research stage: ' + id);
    ids.add(id);
    return [
      id,
      z.strictObject({
        conclusion: text.describe(question),
        evidence: z.enum(evidence).describe('Cite the inspected record or source for this stage.'),
        basis: text.describe(
          'Explain how this evidence and the applicable rule establish the conclusion for this stage.',
        ),
      }),
    ] as const;
  });
  return z.strictObject(Object.fromEntries(entries));
}

/** Ordinary reports keep their existing response shape. */
export function reportSchema(stages?: readonly ResearchStage[]) {
  if (!stages?.length) return researchReportSchema;
  const { properties, required } = researchReportSchema;
  const lifecycle = z.toJSONSchema(researchLifecycle(stages), { target: 'draft-7' });
  delete lifecycle.$schema;
  return {
    ...researchReportSchema,
    properties: { ...properties, lifecycle },
    required: [...required, 'lifecycle'],
  };
}
