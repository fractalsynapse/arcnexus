import { capturedBlobs, textDigest } from '../../foundation/src/index.js';
import type { Milestone } from '../../direction/src/index.js';
import { team } from '../../team/src/index.js';
import type { HostTask } from './index.js';
import { taskPlan } from './task-records.js';

interface Preparation {
  id: string;
  revision: string;
  assignment: string;
  checks: string[];
  inventory: string;
  digest: string;
}

function identity(milestone: Milestone) {
  return textDigest(JSON.stringify(milestone));
}

/** Match both the immutable source and the complete bound assignment after sequencing. */
export function preparedSupplier(task: HostTask, milestone: Milestone) {
  if (!milestone.checkpointFrom) return;
  const assignment = identity(milestone);
  const revision = task.capture.source.revision;
  const prepared = task
    .observations<{ supplierPreparation?: Preparation }>()
    .findLast(
      ({ supplierPreparation: p }) => p?.assignment === assignment && p.revision === revision,
    )?.supplierPreparation;
  if (prepared) task.restoreArtifact(prepared.inventory, prepared.digest);
  return prepared;
}

/** The Host may inventory the supplier's immutable baseline during producer work. No provider or writer is lent. */
async function prepare(task: HostTask, producer: Milestone, signal: AbortSignal) {
  const pending = taskPlan(task)?.milestones.filter(
    (m) =>
      m.checkpointFrom === producer.id && m.owner !== producer.owner && !preparedSupplier(task, m),
  );
  if (!pending?.length) return;
  const { source } = task.capture;
  const blobs = await capturedBlobs(source.root, source.revision, signal);
  signal.throwIfAborted();
  for (const milestone of pending) recordPreparation(task, milestone, blobs);
}
function recordPreparation(task: HostTask, milestone: Milestone, blobs: Map<string, string>) {
  const { source, components } = task.capture;
  const owners = Object.values(components);
  const files = Array.from(blobs).filter(([path]) => {
    const match = team.ownerFor(owners, path);
    return match.kind === 'owned' && match.owner.id === milestone.owner;
  });
  const checks = milestone.steps.flatMap((step) =>
    step.inapplicable
      ? []
      : task.capture.inspectVerification(milestone.owner, step.activity).grants.shell.verification,
  );
  const body = JSON.stringify({
    revision: source.revision,
    owner: milestone.owner,
    files: Object.fromEntries(files),
  });
  const inventory = task.store('supplier-baseline.json', body);
  task.note({
    supplierPreparation: {
      id: milestone.id,
      revision: source.revision,
      assignment: identity(milestone),
      checks: [...new Set(checks)],
      inventory,
      digest: textDigest(body),
    } satisfies Preparation,
  });
}

/** Drain both operations before checkpointing or releasing the claim. */
export async function withSupplierPreparation<T>(
  task: HostTask,
  milestone: Milestone,
  signal: AbortSignal,
  work: () => Promise<T>,
) {
  const [preparation, result] = await Promise.allSettled([
    prepare(task, milestone, signal),
    work(),
  ]);
  signal.throwIfAborted();
  if (result.status === 'rejected') throw result.reason;
  if (preparation.status === 'rejected') throw preparation.reason;
  return result.value;
}
