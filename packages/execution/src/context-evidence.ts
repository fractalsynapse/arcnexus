import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { HostTask } from './index.js';

type EvidenceTask = Pick<HostTask, 'evidence' | 'store'>;

/** Reference complete immutable task history without replaying every artifact path into the prompt. */
export function retainedEvidence(
  task: EvidenceTask,
  current: readonly (string | undefined)[] = [],
): string[] {
  const references = [
    ...new Set(
      task.evidence.filter((path) => !/-retained-evidence-[a-f0-9]{64}\.json$/.test(path)),
    ),
  ];
  const direct = current.filter((path) => path !== undefined);
  if (!references.length) return direct;
  const index = {
    kind: 'retained-task-evidence',
    instructions:
      'Complete historical artifact references. Read relevant observations through mapped read-file. Current assignment diagnostics and accepted criteria remain authoritative; historical failures may already be resolved.',
    references,
  };
  const path = registeredContextEvidence(task, 'retained-evidence', index, references);
  return [...new Set([path, ...direct])];
}

/** Reuse a complete authorized context artifact while its contents retain the same identity. */
export function registeredContextEvidence(
  task: EvidenceTask,
  prefix: string,
  document: unknown,
  identitySource = document,
) {
  const identity = createHash('sha256').update(JSON.stringify(identitySource)).digest('hex');
  const name = `${prefix}-${identity}.json`;
  const prior = task.evidence.findLast((path) => path.endsWith(`-${name}`) && existsSync(path));
  return prior ?? task.store(name, JSON.stringify(document, null, 2));
}
