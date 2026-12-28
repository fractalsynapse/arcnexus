import { duringVerification } from './correction-turns.js';
import { amendmentChecks } from './amendment-checks.js';
import { taskPlan } from './task-records.js';
import type { Milestone } from '../../direction/src/index.js';
import type { HostTask } from './index.js';
import {
  completionChecks,
  verifyActivity,
  verifyAssignmentActivity,
  type StewardScope,
} from './steward-check.js';

/** Follow direct validation edges only. They are neither deliveries nor new writing authority. */
export function affectedConsumers(task: HostTask, node: Milestone, scope: StewardScope) {
  const { capture } = task;
  const producer = capture.components[node.owner];
  if (!producer || producer.activityFlow.verification?.after !== scope.activity) return [];
  const owners = new Set(producer.dependencies?.validation ?? []);
  // A client built against an earlier boundary of this owner must also accept the implementation.
  const nodes = taskPlan(task)?.milestones ?? [];
  const boundary = new Set(
    nodes.filter((m) => m.owner === node.owner && m.id !== node.id).map((m) => m.id),
  );
  for (const dependency of nodes) {
    if (dependency.owner === node.owner) continue;
    if (dependency.behavior?.effects.some((effect) => effect.writer === node.id))
      owners.add(dependency.owner);
    if (!node.dependsOn?.includes(dependency.id)) continue;
    if (
      dependency.checkpointFrom === node.id ||
      dependency.dependsOn?.some((id) => boundary.has(id))
    )
      owners.add(dependency.owner);
  }
  return [...owners].map((owner) => {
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
  for (const target of affectedConsumers(task, node, scope)) {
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

function scopedChecks(task: HostTask, node: Milestone, scope: StewardScope) {
  if (task.capture.components[node.owner]?.activityFlow.verification?.after === scope.activity)
    return amendmentChecks(task, node)?.verification;
}

/** Allow optional probes but never run required consumer checks before producer self-review. */
export async function completeSequence(...args: Parameters<typeof completionChecks>) {
  const [task, node, scope, checks, correction, signal] = args;
  const policy = scopedChecks(task, node, scope);
  if (policy) return completionChecks(task, node, scope, checks, correction, signal, policy);
  if (task.capture.components[node.owner]?.activityFlow.verification?.after !== scope.activity)
    return completionChecks(...args);
  return duringVerification(
    async () => (await completionChecks(...args)) ?? consumers(task, node, scope, signal),
  );
}

/** A recovered sequence must also account for consumer evidence on the resumed tree. */
export async function recheckSequence(...args: Parameters<typeof verifyAssignmentActivity>) {
  const [task, node, scope, signal] = args;
  const policy = scopedChecks(task, node, scope);
  if (policy) return verifyAssignmentActivity(task, node, scope, signal, policy, true);
  return (await verifyAssignmentActivity(...args)) ?? consumers(task, node, scope, signal);
}
