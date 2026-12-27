import type { Capture } from '../../architecture/src/index.js';
import type { Milestone } from '../../direction/src/index.js';
import type { HostTask } from './index.js';
import {
  completionChecks,
  verifyActivity,
  verifyAssignmentActivity,
  type StewardScope,
} from './steward-check.js';

/** Follow direct validation edges only. They are neither deliveries nor new writing authority. */
export function affectedConsumers(capture: Capture, node: Milestone, scope: StewardScope) {
  const producer = capture.components[node.owner];
  if (!producer || producer.activityFlow.verification?.after !== scope.activity) return [];
  return (producer.dependencies?.validation ?? []).map((owner) => {
    const contract = capture.components[owner]?.activityFlow.verification;
    if (!contract) throw Error('Missing consumer verification for ' + owner);
    const mode = scope.activityVerification?.mode ?? 'completion';
    return { owner, activity: contract.after, activityVerification: { mode, milestone: node.id } };
  });
}

/** The initiating steward owns the correction. Keep the failing check's actual consumer identity. */
async function consumers(
  task: HostTask,
  node: Milestone,
  scope: StewardScope,
  signal: AbortSignal,
) {
  for (const target of affectedConsumers(task.capture, node, scope)) {
    const failed = await verifyActivity(task, target, signal, 'captured-applicability');
    if (failed)
      return {
        ...failed,
        owner: target.owner,
        activity: scope.activity,
        diagnostic:
          'Affected consumer ' +
          target.owner +
          ' failed ' +
          failed.id +
          '\n' +
          (failed.diagnostic ?? failed.log),
      };
  }
}

/** Allow optional probes but never run required consumer checks before producer self-review. */
export async function completeSequence(...args: Parameters<typeof completionChecks>) {
  const [task, node, scope, , , signal] = args;
  return (await completionChecks(...args)) ?? consumers(task, node, scope, signal);
}

/** A recovered sequence must also account for consumer evidence on the resumed tree. */
export async function recheckSequence(...args: Parameters<typeof verifyAssignmentActivity>) {
  const [task, node, scope, signal] = args;
  return (await verifyAssignmentActivity(...args)) ?? consumers(task, node, scope, signal);
}
