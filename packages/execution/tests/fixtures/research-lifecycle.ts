import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ActivationInput } from '../../../agent/src/index.js';

export const stages = [
  { id: 'open', question: 'What starts the flow?', evidence: ['trace/1'] },
  { id: 'resume', question: 'What resumes it?', evidence: ['trace/2'] },
];
const open = {
  conclusion: 'The caller opens the stream.',
  evidence: 'trace/1',
  basis: 'The first event records an open.',
};
const resume = {
  conclusion: 'The worker resumes the stream.',
  evidence: 'trace/2',
  basis: 'The second event identifies the worker.',
};
/** Only the repaired report can reach the retained caller. */
export function assertRepairedLifecycle(activations: readonly ActivationInput[]) {
  assert.deepEqual(
    activations.map((a) => a.selection.activity),
    ['planning', 'research', 'research', 'research', 'planning'],
  );
  const path = activations.at(-1)?.task.evidence?.find((p) => String(p).endsWith('research.md'));
  const markdown = readFileSync(String(path), 'utf8');
  for (const stage of [open, resume])
    for (const field of Object.values(stage)) assert.ok(markdown.includes(field));
}

/** Omit one stage, borrow unrelated evidence, then provide both records. */
export function repairs(report: object) {
  return [
    { ...report, lifecycle: { open } },
    { ...report, lifecycle: { open, resume: { ...resume, evidence: open.evidence } } },
    { ...report, lifecycle: { open, resume } },
  ];
}
