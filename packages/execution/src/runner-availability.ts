import { isDeepStrictEqual } from 'node:util';
import { deployedSupervision, type Supervision } from './test-stack-protocol.js';
import type { HostTask } from './index.js';
import type { Milestone, Plan } from '../../direction/src/index.js';

export type RunnerBinding = Supervision & { command: string };
interface Availability {
  execution: string;
  revision: string;
  receipt: string;
  image: string;
  bindings: RunnerBinding[];
}

/** Expose only the Host's successful probe for this receipt, owner and linked consumers. */
export function runnerAvailability(
  task: HostTask,
  milestone: Pick<Milestone, 'owner'>,
  plan?: Plan,
  requests?: readonly { requester: string }[],
) {
  const record = currentProbe(task);
  if (!record) return;
  const owners = new Set([milestone.owner]);
  for (const consumer of plan?.milestones ?? [])
    if (requests?.some((r) => r.requester === consumer.id)) owners.add(consumer.owner);
  const deployed = deployedSupervision();
  const bindings = record.bindings.filter(
    (b) =>
      owners.has(b.owner) &&
      (!b.fixture || task.config.postgresql?.admission?.receipt === record.receipt) &&
      deployed.some((d) => isDeepStrictEqual(d, b)),
  );
  if (!bindings.length) return;
  const { execution, revision, receipt, image } = record;
  return {
    execution,
    revision,
    receipt,
    image,
    bindings,
    purpose: 'Provisioning only. Check results remain required.',
  };
}

function currentProbe(task: HostTask) {
  const { runtime, testStackSocket } = task.config;
  if (!testStackSocket || !runtime || !task.journal.stagingReceipt) return;
  const record = task
    .observations<{ commandAvailability?: Availability }>()
    .findLast((e) => e.commandAvailability)?.commandAvailability;
  if (
    !record?.bindings?.length ||
    record.revision !== task.capture.source.revision ||
    record.image !== runtime.image ||
    record.receipt !== task.journal.stagingReceipt ||
    record.execution !== task.taskID
  )
    return;
  return record;
}
