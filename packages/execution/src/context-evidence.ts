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

/** Keep the current decision inline and move complete prior replies into scoped artifacts. */
export function compactedActivityContext(task: EvidenceTask, assignment: unknown) {
  const fields = record(assignment);
  if (!fields) return assignment;
  const { clarifications, supplierAnswers, localRepair } = fields;
  const prior = Array.isArray(clarifications) && clarifications.length > 1;
  const suppliers = Array.isArray(supplierAnswers) && supplierAnswers.length;
  const repair = record(localRepair);
  const original = repair?.originatingFinding;
  if (!prior && !suppliers && !original) return assignment;
  return {
    ...fields,
    ...(prior && {
      clarifications: clarifications.slice(-1),
      earlierClarifications: readableContext(
        task,
        'earlier-clarifications',
        clarifications.slice(0, -1),
      ),
    }),
    ...(suppliers && {
      supplierAnswers: readableContext(task, 'supplier-answers', supplierAnswers),
    }),
    ...(original !== undefined && {
      localRepair: {
        ...repair,
        originatingFinding: readableContext(task, 'originating-repair', original),
      },
    }),
  };
}

/** Recognize object-shaped assignments without changing other caller inputs. */
function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Expose the full original through the same authorized read-file path as other evidence. */
function readableContext(task: EvidenceTask, kind: string, value: unknown) {
  return {
    evidence: registeredContextEvidence(task, kind, value),
    instructions: 'Read the complete retained record using the mapped read-file operation.',
  };
}
