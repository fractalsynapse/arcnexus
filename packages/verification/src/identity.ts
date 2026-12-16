import { textDigest } from '../../foundation/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import { hostTask, completeInputs, type CommandObservation } from '../../execution/src/index.js';
import type { TaskSession } from '../../workflow/src/index.js';
import type { Candidate, VerificationIdentity } from './index.js';

/** Identify the work, authority, complete promise and actual observations assessed together. */
export function verificationIdentity(
  session: TaskSession,
  plan: Plan,
  candidate: Candidate,
  checks: unknown,
): VerificationIdentity {
  const task = hostTask(session);
  return {
    tree: candidate.digest,
    base: task.config.capture.source.revision,
    capture: task.capture.source.revision,
    acceptance: textDigest(JSON.stringify({ goal: task.goal, plan })),
    inputs: textDigest(JSON.stringify({ ownerEvidence: candidate.ownerEvidenceDigest, checks })),
  };
}

import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';

/** Accept only the latest matching Host observation with a complete, unchanged evidence file. */
export function applicableCommand(
  required: Pick<CommandObservation, 'command' | 'cwd' | 'inputs'>,
  events: readonly CommandObservation[],
) {
  if (!completeInputs(required.inputs)) return;
  const latest = events.findLast(
    (event) =>
      event.command === required.command &&
      event.cwd === required.cwd &&
      isDeepStrictEqual(event.inputs, required.inputs),
  );
  if (!latest || latest.status !== 0 || latest.diagnostic) return;
  try {
    if (textDigest(readFileSync(latest.log, 'utf8')) === latest.digest) return latest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
