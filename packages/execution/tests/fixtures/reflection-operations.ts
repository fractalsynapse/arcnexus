import type { HostTask } from '../../src/index.js';
import assert from 'node:assert/strict';
export function verifyOperations(
  profile: unknown,
  { first, last, request, sequence }: ReturnType<typeof recordOperations>,
) {
  assert.partialDeepStrictEqual(profile, {
    activity: 'updating',
    activations: 2,
    nativeElapsedMs: 510,
    completed: { 'read-file': 2 },
    repeatedReads: [{ path: 'guide.yaml', sequences: [first, last] }],
    refusals: [
      {
        name: 'lookup',
        request,
        sequence,
        reason: 'Unavailable',
        arguments: { action: 'survey', input: { execution: 'other-run' } },
      },
    ],
  });
}

export function recordOperations(parent: HostTask, actor: { component: string; activity: string }) {
  const note = (fields: Record<string, unknown>) => {
    parent.note({ operation: { ...actor, ...fields } });
    return parent.journal.timeline().at(-1)!.sequence;
  };
  const read = { phase: 'completed', name: 'read-file', readPath: 'guide.yaml' };
  const first = note(read);
  note({ ...read, component: 'other' });
  const last = note(read);
  const source = parent.store(
    'mcp-observation.json',
    JSON.stringify({
      name: 'lookup',
      call: 'a',
      phase: 'started',
      args: { action: 'survey', input: { execution: 'other-run', text: 'unused payload' } },
    }),
  );
  const request = note({ name: 'lookup', call: 'a', phase: 'started', source });
  const sequence = note({ name: 'lookup', call: 'a', phase: 'refused', refusal: 'Unavailable' });
  return { first, last, request, sequence };
}
