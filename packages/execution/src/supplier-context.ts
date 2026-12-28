import { provisioning } from './provisioning.js';
import { taskPlan } from './task-records.js';
import { runnerAvailability } from './runner-availability.js';
import { isDeepStrictEqual } from 'node:util';
import type { ActivityCheckpoint, TaskEvent } from '../../workflow/src/index.js';
import {
  dependencyReview,
  supplierLinkDiagnostic,
  type Milestone,
} from '../../direction/src/index.js';
import type { HostTask } from './index.js';
import type { correctionFinding } from './correction.js';

interface SupplierObservation {
  projectRequest?: {
    scope: string;
    kind: string;
    milestone?: unknown;
    owner?: unknown;
    criterion?: unknown;
  };
  activation?: ActivityCheckpoint;
}

/** Deliver complete recorded supplier replies to the milestone that requested them. */
export function supplierContext(events: readonly TaskEvent[], milestone: string) {
  const supplies = events.flatMap((event) =>
    'plan' in event && event.supplier ? [event.supplier] : [],
  );
  const incoming = supplies.filter(({ milestone: supplier }) => supplier === milestone);
  const outgoing = supplies.filter(({ request }) => request.requester === milestone);
  const answers = outgoing.map(({ milestone: supplier, request }) => ({
    question: request.question ?? request.reason,
    supplier,
    replies: events.flatMap((event) => {
      if (!('activation' in event)) return [];
      const { milestone, outcome, step } = event.activation;
      if (milestone !== supplier || outcome.kind !== 'completed') return [];
      return [{ step, answer: outcome.answer, evidence: outcome.evidence }];
    }),
  }));
  return {
    ...(incoming.length ? { supplierRequests: incoming.map(({ request }) => request) } : {}),
    ...(answers.length ? { supplierAnswers: answers } : {}),
  };
}

/** Preserve exact accepted identities in both activation context and tool diagnostics. */
export function supplierLink({ id, owner, criteria }: Milestone) {
  return { milestone: id, owner, criteria: criteria.map((criterion) => criterion.id) };
}

/** Use the scheduled request as the canonical copy of an identical originating finding. */
export function supplierAssignment(
  task: HostTask,
  events: readonly TaskEvent[],
  milestone: Milestone,
  activity: string,
  finding: ReturnType<typeof correctionFinding>,
) {
  const plan = taskPlan(task);
  const context = supplierContext(events, milestone.id);
  const requests = context.supplierRequests;
  return {
    ...context,
    behavior: milestone.behavior,
    consumers: plan?.milestones.flatMap(({ id, behavior }) =>
      behavior?.effects.some((e) => e.writer === milestone.id && id !== milestone.id)
        ? [{ id, behavior }]
        : [],
    ),
    dependencyReview: dependencyReview(plan, milestone.id),
    provisioning: provisioning(task, milestone, activity),
    runnerAvailability: runnerAvailability(task, milestone, plan, requests),
    supplierLinks: plan?.milestones
      .filter(({ owner }) => owner !== milestone.owner)
      .map(supplierLink),
    finding: requests?.some((request) => isDeepStrictEqual(request, finding)) ? undefined : finding,
    answerRequired: supplierAnswerRequired(events, milestone, activity, requests),
  };
}

/** Keep an unanswered supplier question open through the final applicable steward step. */
function supplierAnswerRequired(
  events: readonly TaskEvent[],
  milestone: Milestone,
  activity: string,
  requests: ReturnType<typeof supplierContext>['supplierRequests'],
) {
  const last = milestone.steps.findLast(
    (step) => step.activity !== 'release' && !step.inapplicable,
  );
  if (last?.activity !== activity) return false;
  if (!requests?.some(({ question }) => question)) return false;
  return !events.some(
    (event) =>
      'activation' in event &&
      event.activation.milestone === milestone.id &&
      event.activation.outcome.kind === 'completed' &&
      event.activation.outcome.answer,
  );
}

/** Return a legacy rejected handoff to its original caller without rewriting journal history. */
export function retainedSupplierRepair(
  task: HostTask,
  milestone: Milestone,
  activity: string,
  history: readonly (TaskEvent & SupplierObservation)[],
) {
  const scope = task.inboxScope(
    { component: milestone.owner, activity },
    {
      milestone: {
        id: milestone.id,
        step: milestone.steps.find((step) => step.activity === activity),
      },
      acceptance: milestone.criteria,
    },
  );
  const index = history.findLastIndex(
    ({ projectRequest, activation }) =>
      projectRequest?.scope === scope ||
      (activation?.milestone === milestone.id && activation.step === activity),
  );
  const latest = history[index];
  const request = latest?.projectRequest ?? latest?.activation?.outcome;
  if (request?.kind !== 'supplier') return {};
  // A later plan may introduce this very supplier. Only existing links needed a criterion.
  const plan = history.slice(0, index).findLast((event) => 'plan' in event)?.plan;
  const diagnostic = supplierLinkDiagnostic(plan, { ...request, requester: milestone.id });
  return diagnostic ? { responseRepair: diagnostic } : {};
}
