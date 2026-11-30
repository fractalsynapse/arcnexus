import type { ProjectSource } from '../../../architecture/src/source.js';
import { dataOperation, type DataScope } from '../../../data/src/index.js';
import { z } from 'zod';
import { executionDelivery } from '../execution-delivery.js';
import { executionObservations, type ExecutionPhase } from '../execution-resources.js';
import { selectOutcomeFile } from '../outcome-file-selection.js';
import { outcomeFile } from '../outcome-schema.js';
import type { loadExecutionEvents } from './execution-events.js';

export interface ExecutionFileReaders {
  source(scope: DataScope, revision: string): Promise<ProjectSource | undefined>;
  evidence(scope: DataScope, source: string): Promise<string>;
}

type Load = (scope: DataScope, execution: string) => ReturnType<typeof loadExecutionEvents>;
type Selection = {
  path: string;
  content?: string | null;
  before?: string | null;
  artifact?: string;
  revision?: string;
};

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
      const { events, task } = await load(scope, execution);
      const selected = sequence
        ? selectOutcomeFile(events, sequence, file)
        : deliveredFile(events, execution, phase, file);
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
) {
  return executionDelivery(events, execution, phase, null).changedPaths.includes(path)
    ? { path }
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
  selected: Selection,
  revision: string,
  captured: string,
) {
  const { path, artifact, content, before } = selected;
  if (artifact?.startsWith('/')) return textFile(path, await readers.evidence(scope, artifact));
  if (content !== undefined)
    return textFile(
      path,
      content ?? before ?? null,
      content === null ? 'Proposed removal' : 'Proposed file',
    );
  const pinned = selected.revision ?? revision;
  const repoPath = artifact ?? path;
  const text = await sourceText(readers, scope, pinned, repoPath);
  if (text !== undefined) return textFile(path, text);
  if (selected.revision || pinned === captured)
    return textFile(path, null, 'This file is unavailable at the recorded revision.');
  const previous = await sourceText(readers, scope, captured, repoPath);
  return textFile(
    path,
    previous ?? null,
    previous === undefined
      ? 'This file is unavailable at the recorded revision.'
      : 'Showing the captured version before removal.',
  );
}

async function sourceText(
  readers: ExecutionFileReaders,
  scope: DataScope,
  revision: string,
  path: string,
) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision))
    throw new Error('Recorded file revision is invalid');
  const source = await readers.source(scope, revision);
  if (source?.files?.includes(path)) return source.read(path);
}

function textFile(path: string, content: string | null, note?: string) {
  return content?.includes('\0')
    ? { path, content: null, note: 'This file is binary.' }
    : { path, content, note };
}
