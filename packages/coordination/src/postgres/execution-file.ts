import { isAbsolute } from 'node:path';
import { ProjectRevisionUnavailable } from '../../../architecture/src/index.js';
import type { ProjectSource } from '../../../architecture/src/source.js';
import { dataOperation, type DataScope } from '../../../data/src/index.js';
import { textDigest } from '../../../foundation/src/index.js';
import { z } from 'zod';
import { executionDelivery } from '../execution-delivery.js';
import { executionObservations, type ExecutionPhase } from '../execution-resources.js';
import { selectOutcomeFile, type OutcomeFileSelection } from '../outcome-file-selection.js';
import { outcomeFile } from '../outcome-schema.js';
import type { loadExecutionEvents } from './execution-events.js';
import { readHostText, type EvidenceRoots } from './host-evidence.js';

export interface ExecutionFileReaders {
  source(scope: DataScope, revision: string): Promise<ProjectSource | undefined>;
  evidence(scope: DataScope): Promise<EvidenceRoots | undefined>;
}

type Load = (scope: DataScope, execution: string) => ReturnType<typeof loadExecutionEvents>;
/** Serve only files referenced by the selected execution or one of its retained outcomes. */
export function executionFileRead(
  load: Load,
  phase: ExecutionPhase,
  readers: ExecutionFileReaders,
) {
  return dataOperation(
    z.strictObject({
      execution: z.string(),
      file: z.string(),
      sequence: z.string().regex(/^\d+$/).optional(),
    }),
    outcomeFile,
    async (scope, { execution, file, sequence }) => {
      const { events, retained, task } = await load(scope, execution);
      const selected = sequence
        ? selectOutcomeFile(events, sequence, file, retained)
        : deliveredFile(events, execution, phase, file, task.revision);
      if (!selected) throw new Error('File is unavailable in this execution result');
      const revision = deliveryRevision(events, execution, phase) ?? task.revision;
      return fileContent(readers, scope, selected, revision, task.revision);
    },
  );
}

function deliveredFile(
  events: Awaited<ReturnType<Load>>['events'],
  execution: string,
  phase: ExecutionPhase,
  path: string,
  baseline: string,
) {
  return executionDelivery(events, execution, phase, null).changedPaths.includes(path)
    ? { path, baseline }
    : undefined;
}

function deliveryRevision(
  events: Awaited<ReturnType<Load>>['events'],
  execution: string,
  phase: ExecutionPhase,
) {
  type Fact = { outcome?: { kind: string; commit?: string }; checkpoint?: { head: string } };
  let merged: string | undefined;
  let checkpoint: string | undefined;
  for (const { record } of executionObservations<Fact>(events, execution, phase)) {
    if (record.outcome?.kind === 'merged') merged = record.outcome.commit ?? merged;
    if (record.checkpoint) checkpoint = record.checkpoint.head;
  }
  return merged ?? checkpoint;
}

async function fileContent(
  readers: ExecutionFileReaders,
  scope: DataScope,
  selected: OutcomeFileSelection,
  revision: string,
  captured: string,
) {
  const { path, artifact, content } = selected;
  if (artifact && isAbsolute(artifact)) {
    const roots = await readers.evidence(scope);
    if (!roots) throw new Error('This project has no mounted Host evidence');
    return textFile(path, await readHostText(roots, artifact));
  }
  if (content !== undefined) return proposedFile(readers, scope, selected, content, captured);
  const pinned = selected.revision ?? revision;
  const repoPath = artifact ?? path;
  const after = await sourceText(readers, scope, pinned, repoPath);
  if (!selected.baseline) return textFile(path, after ?? null, unavailable(after));
  const before =
    pinned === selected.baseline
      ? after
      : await sourceText(readers, scope, selected.baseline, path);
  return comparedFile(path, before, after);
}

async function proposedFile(
  readers: ExecutionFileReaders,
  scope: DataScope,
  { path, before, revision, expected }: OutcomeFileSelection,
  after: string | null,
  captured: string,
) {
  const prior =
    before === undefined ? await sourceText(readers, scope, revision ?? captured, path) : before;
  const digest = typeof prior === 'string' ? textDigest(prior) : prior;
  const matched = expected === undefined || digest === expected ? prior : undefined;
  return comparedFile(path, matched, after, after === null ? 'Proposed removal.' : 'Proposed file');
}

function comparedFile(
  path: string,
  before: string | null | undefined,
  after: string | null | undefined,
  label?: string,
) {
  const known = before !== undefined && after !== undefined;
  const removed = after === null && typeof before === 'string';
  const note = [label, removed ? 'Showing the version before removal.' : unavailable(after)]
    .filter(Boolean)
    .join(' ');
  const file = textFile(path, after ?? (removed ? before : null), note || undefined);
  const diff =
    known && file.content !== null && !before?.includes('\0')
      ? removed
        ? { removed: true as const }
        : { before }
      : undefined;
  return { ...file, diff };
}

function unavailable(content: string | null | undefined) {
  if (content == null) return 'This file is unavailable at the recorded revision.';
}

async function sourceText(
  readers: ExecutionFileReaders,
  scope: DataScope,
  revision: string,
  path: string,
) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision))
    throw new Error('Recorded file revision is invalid');
  const source = await readers.source(scope, revision).catch((error: unknown) => {
    if (!(error instanceof ProjectRevisionUnavailable)) throw error;
  });
  if (!source) return;
  if (source.files?.includes(path)) return source.read(path);
  if (!source.paths.includes(path)) return null;
}

function textFile(path: string, content: string | null, note?: string) {
  return content?.includes('\0')
    ? { path, content: null, note: 'This file is binary.' }
    : { path, content, note };
}
