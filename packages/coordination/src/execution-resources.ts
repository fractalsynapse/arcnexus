import { z } from 'zod';
import type { JournalEvent } from './journal-types.js';

export {
  ExecutionResponses,
  nativeMessageKey,
  type ModelResponseReference,
} from './execution-responses.js';

export const executionResponseRoute = '/agent-response';
export const executionFileRoute = '/file';
export const executionFilesRoute = '/files';
export const executionFilePaths = z.strictObject({
  paths: z.array(z.string()),
  changed: z.array(z.string()),
});
export type ExecutionFilePaths = z.infer<typeof executionFilePaths>;

/** Identify the exact recorded result beneath the selected execution's resource. */
export function executionResponsePath(detail: string, sequence: string) {
  return detail + executionResponseRoute + '?sequence=' + encodeURIComponent(sequence);
}

export interface CandidateEdits extends StewardEdits {
  plannerEdits?: { edits: { path: string }[] };
  editReceipt?: { path: string };
  architectureWrite?: { path: string };
}

export interface StewardEdits {
  owner?: string;
  activity?: string;
  edits?: readonly { path: string }[];
}

/** Recognize the Host receipt for edits made under a named steward activity. */
export function recordedStewardEdits({ owner, activity, edits }: StewardEdits) {
  return owner && activity ? (edits ?? []) : [];
}

/** Count changed paths once across native, transferred and guide edit records. */
export function addChangedPaths(changed: Set<string>, record: CandidateEdits) {
  const { editReceipt, architectureWrite, plannerEdits } = record;
  for (const edit of [
    editReceipt,
    architectureWrite,
    ...(plannerEdits?.edits ?? []),
    ...recordedStewardEdits(record),
  ]) {
    if (edit?.path) changed.add(edit.path);
  }
}

/** Identify a new candidate tree from the same receipts used for the changed-file count. */
export function candidateEdited(record: CandidateEdits) {
  return Boolean(
    record.plannerEdits ||
    record.editReceipt ||
    record.architectureWrite ||
    recordedStewardEdits(record).length,
  );
}

export const executionPhase = z.enum(['plan', 'architect', 'run']);
export type ExecutionPhase = z.infer<typeof executionPhase>;

export const executionReference = z.strictObject({
  execution: z.string(),
  attempt: z.string().optional(),
  revision: z.string(),
  active: z.boolean(),
  startedAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  task: z
    .strictObject({
      instruction: z.string(),
      goalId: z.string().nullable(),
      result: z.string().nullable(),
    })
    .nullable()
    .optional(),
});
export type ExecutionReference = z.infer<typeof executionReference>;

export function executionResource(phase: ExecutionPhase) {
  return phase + '-executions';
}

export function executionNotice(phase: ExecutionPhase) {
  return phase + '-change';
}

/** Identify a staging receipt's recorded pull request without inventing a link. */
export function recordedPullReference(evidence?: readonly unknown[]) {
  return evidence?.find(
    (value): value is string =>
      typeof value === 'string' &&
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(value),
  );
}

/** Include the selected run and the Architect child admitted to deliver its approved batch. */
export function* executionObservations<T>(
  events: readonly JournalEvent[],
  execution: string,
  phase: ExecutionPhase,
) {
  const roots = new Set(events.filter(({ taskID }) => taskID === execution).map(({ run }) => run));
  const delivery = events.findLastIndex(
    ({ taskID, observation }) =>
      taskID === execution &&
      !!(observation as { architectureDelivery?: string } | null)?.architectureDelivery,
  );
  for (const [index, { taskID, parent, observation }] of events.entries()) {
    if (!observation) continue;
    const root = taskID === execution;
    if (
      root ||
      (phase === 'architect' &&
        delivery >= 0 &&
        index > delivery &&
        parent !== undefined &&
        roots.has(parent))
    )
      yield { root, record: observation as T };
  }
}

export { finalCodexMessage } from './execution-responses.js';
