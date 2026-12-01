import { isAbsolute } from 'node:path';
import { ProjectRevisionUnavailable } from '../../../architecture/src/index.js';
import type { ProjectSource } from '../../../architecture/src/source.js';
import { dataOperation, type DataScope } from '../../../data/src/index.js';
import { textDigest } from '../../../foundation/src/index.js';
import { z } from 'zod';
import { executionDelivery } from '../execution-delivery.js';
import {
  executionFilePaths,
  executionObservations,
  type ExecutionPhase,
} from '../execution-resources.js';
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
      repository: z.literal('true').optional(),
    }),
    outcomeFile,
    async (scope, { execution, file, sequence, repository }) => {
      const { events, retained, task } = await load(scope, execution);
      const delivery = deliveryRevisions(events, execution, phase, task.revision);
      const selected = sequence
        ? selectOutcomeFile(events, sequence, file, retained)
        : deliveredFile(events, execution, phase, file, delivery.baseline);
      if (selected) return fileContent(readers, scope, selected, delivery.head, task.revision);
      if (repository && phase === 'run' && !sequence)
        return capturedRepositoryFile(readers, scope, delivery.head ?? task.revision, file);
      throw new Error('File is unavailable in this execution result');
    },
  );
}

/** List only tracked regular files and the retained changed paths for the selected Run. */
export function executionFilesRead(load: Load, readers: ExecutionFileReaders) {
  const input = z.strictObject({ execution: z.string(), repository: z.literal('true').optional() });
  return dataOperation(input, executionFilePaths, async (scope, { execution, repository }) => {
    const { events, task } = await load(scope, execution);
    const { changedPaths: changed } = executionDelivery(events, execution, 'run', null);
    if (!repository) return { paths: changed, changed };
    const delivery = deliveryRevisions(events, execution, 'run', task.revision);
    const source = await recordedSource(readers, scope, delivery.head ?? task.revision);
    if (!source) throw new Error('The retained repository tree is unavailable.');
    return { paths: [...new Set([...(source.files ?? []), ...changed])], changed };
  });
}

async function capturedRepositoryFile(
  readers: ExecutionFileReaders,
  scope: DataScope,
  revision: string,
  path: string,
) {
  const source = await recordedSource(readers, scope, revision);
  if (source?.files?.includes(path)) return textFile(path, source.read(path));
  throw new Error('File is unavailable in this execution result');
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

function deliveryRevisions(
  events: Awaited<ReturnType<Load>>['events'],
  execution: string,
  phase: ExecutionPhase,
  captured: string,
) {
  type Fact = {
    outcome?: { kind: string; commit?: string };
    checkpoint?: { head: string };
    baseRevision?: string;
    publication?: { head: string; parent?: string };
  };
  let merged: string | undefined;
  let head: string | undefined;
  let baseline = captured;
  let workspaceBase = captured;
  for (const { record } of executionObservations<Fact>(events, execution, phase)) {
    if (record.outcome?.kind === 'merged') merged = record.outcome.commit ?? merged;
    workspaceBase = record.baseRevision ?? workspaceBase;
    if (record.checkpoint) {
      head = record.checkpoint.head;
      baseline = workspaceBase;
    }
    if (record.publication) {
      head = record.publication.head;
      baseline = record.publication.parent ?? workspaceBase;
    }
  }
  return { head: merged ?? head, baseline };
}

async function fileContent(
  readers: ExecutionFileReaders,
  scope: DataScope,
  selected: OutcomeFileSelection,
  revision: string | undefined,
  captured: string,
) {
  const { path, artifact, content } = selected;
  if (artifact && isAbsolute(artifact)) {
    const roots = await readers.evidence(scope);
    if (!roots) throw new Error('This project has no mounted Host evidence');
    return textFile(path, await readHostText(roots, artifact));
  }
  if (content !== undefined) return proposedFile(readers, scope, selected, content, captured);
  return repositoryFile(readers, scope, selected, revision, captured);
}

async function repositoryFile(
  readers: ExecutionFileReaders,
  scope: DataScope,
  selected: OutcomeFileSelection,
  revision: string | undefined,
  captured: string,
) {
  const { path, artifact, baseline } = selected;
  if (selected.activityChange && !selected.revision)
    return textFile(path, null, 'This activity has no recorded file revision.');
  const pinned = selected.revision ?? revision ?? captured;
  const repoPath = artifact ?? path;
  const after = await sourceText(readers, scope, pinned, repoPath);
  if (!baseline || (!selected.revision && !revision)) {
    const note =
      baseline && typeof after === 'string'
        ? 'Showing the captured version before delivery.'
        : unavailable(after);
    return textFile(path, after ?? null, note);
  }
  const before = pinned === baseline ? after : await sourceText(readers, scope, baseline, path);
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
  const source = await recordedSource(readers, scope, revision);
  if (!source) return;
  if (source.files?.includes(path)) return source.read(path);
  if (!source.paths.includes(path)) return null;
}

function recordedSource(readers: ExecutionFileReaders, scope: DataScope, revision: string) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision))
    throw new Error('Recorded file revision is invalid');
  return readers.source(scope, revision).catch((error: unknown) => {
    if (!(error instanceof ProjectRevisionUnavailable)) throw error;
  });
}

function textFile(path: string, content: string | null, note?: string) {
  return content?.includes('\0')
    ? { path, content: null, note: 'This file is binary.' }
    : { path, content, note };
}
