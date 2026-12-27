import { amendmentChecks } from './amendment-checks.js';
import { missingPrediction } from './sequence-replay.js';
import type { HostTask } from './index.js';
import { stewardInput, verificationShell, type StewardScope } from './steward-check.js';
import type { Capture } from '../../architecture/src/index.js';
import type { Milestone } from '../../direction/src/index.js';
import type { ActivityOutcome, TaskEvent } from '../../workflow/src/index.js';

/** Project the canonical cursor so earlier repair findings cannot masquerade as unfinished work. */
export function stewardProgress(
  events: readonly TaskEvent[],
  milestone: Milestone,
  task: HostTask,
  scope: StewardScope,
) {
  const completedActivities = completedSteps(events, milestone);
  const repairs = events.flatMap((event) =>
    'position' in event && event.repair?.milestone === milestone.id ? [event.repair] : [],
  );
  const repair = repairs.at(-1);
  return {
    ...verificationPlan(task, events, milestone, scope),
    completedActivities,
    lastCheckpoint: lastCheckpoint(events, milestone, completedActivities.at(-1)),
    previouslyCompletedActivities: previousCompletion(events, milestone),
    ...(repair
      ? {
          localRepair: {
            ...repair,
            ...(repairs[0] && !sameFinding(repairs[0], repair)
              ? { originatingFinding: repairs[0] }
              : {}),
            targetCompleted: completedActivities.some((activity) => activity === repair.activity),
          },
        }
      : {}),
  };
}

/** Compare exact finding content so a sole rewind is not repeated in its own context. */
function sameFinding(
  left: NonNullable<Extract<TaskEvent, { position: unknown }>['repair']>,
  right: NonNullable<Extract<TaskEvent, { position: unknown }>['repair']>,
) {
  return (
    left.activity === right.activity &&
    left.reason === right.reason &&
    JSON.stringify(left.evidence) === JSON.stringify(right.evidence)
  );
}

/** Keep historical completion distinct from the current post-rewind cursor. */
function previousCompletion(events: readonly TaskEvent[], milestone: Milestone) {
  return [
    ...new Set(
      events.flatMap((event) =>
        'activation' in event &&
        event.activation.milestone === milestone.id &&
        event.activation.owner === milestone.owner &&
        event.activation.outcome.kind === 'completed'
          ? [event.activation.step]
          : [],
      ),
    ),
  ];
}

/** Only an advanced cursor may carry the preceding steward's summary across a scope change. */
function lastCheckpoint(events: readonly TaskEvent[], milestone: Milestone, step?: string) {
  if (!step) return;
  const at = events.findLastIndex((event) => 'position' in event);
  const previous = events
    .slice(0, at)
    .findLast(
      (event) =>
        'activation' in event &&
        event.activation.milestone === milestone.id &&
        event.activation.owner === milestone.owner &&
        event.activation.step === step,
    );
  if (!previous || !('activation' in previous)) return;
  const { outcome } = previous.activation;
  if (outcome.kind === 'completed' && outcome.summary) return { step, summary: outcome.summary };
}

/** Plan observable coverage and distinguish automatic completion from investigative runs. */
function verificationPlan(
  task: HostTask,
  events: readonly TaskEvent[],
  milestone: Milestone,
  scope: StewardScope,
) {
  const { capture } = task;
  const amendment = amendmentChecks(task, milestone);
  const after = capture.components[scope.owner]?.activityFlow.verification?.after;
  const shell =
    (after === scope.activity ? amendment : undefined) ?? verificationShell(capture, scope);
  return {
    componentStrategy: componentStrategy(events, milestone, capture, scope, amendment),
    coveragePlan:
      scope.activity === 'testing'
        ? {
            criteria: milestone.criteria.map(({ id }) => id),
            scenarios: behaviorScenarios(milestone),
            beforeEditing:
              'Map each criterion to a public assertion and a plausible wrong result it rejects. Cover positive and negative paths. Trace the real consumer through its supplier and back. Isolate the deciding condition, keep other inputs valid, and show the protected state remains intact. Identify what a fixture cannot prove and where the production path will be exercised.',
            handoff:
              'Keep the predicted regression distinct. In the summary link criteria to assertions and flag uncovered cases.',
          }
        : undefined,

    completionPlan: completionPlan(shell),
  };
}

function completionPlan(shell: ReturnType<typeof verificationShell>) {
  const automatic = shell?.verification;
  return shell && automatic?.length
    ? {
        automatic,
        serviceOrFixture: automatic.filter(
          (command) =>
            Object.hasOwn(shell.checkServices ?? {}, command) ||
            shell.postgresqlChecks?.includes(command),
        ),
        guidance:
          'Host evaluates automatic checks on completion even with checks omitted from the array. Service or fixture checks may run again. Batch edits and use interactive checks for decisions, required regression evidence or diagnosis. Avoid repeating the final suite just for handoff. Never claim an unobserved pass.',
      }
    : undefined;
}

/** Use only applicable steps behind the active cursor. */
function completedSteps(events: readonly TaskEvent[], milestone: Milestone) {
  const latest = events.findLast((event) => 'position' in event);
  const cursor =
    latest && 'position' in latest ? (latest.position.activities[milestone.id] ?? 0) : 0;
  return milestone.steps
    .slice(0, cursor)
    .filter((step) => !step.inapplicable)
    .map((step) => step.activity);
}

/** Connect each observed outcome to the checks selected by the captured plan. */
function behaviorScenarios(milestone: Milestone) {
  return milestone.criteria.map(({ id: criterion, description: outcome }) => ({
    criterion,
    outcome,
    observations: milestone.steps.flatMap((step) =>
      step.inapplicable
        ? []
        : step.checklist
            .filter((check) => check.criteria.includes(criterion))
            .map(({ expected }) => ({ activity: step.activity, expected })),
    ),
  }));
}

function originalStrategy(
  events: readonly TaskEvent[],
  milestone: Milestone,
  first: string | undefined,
  scope: StewardScope,
) {
  for (const event of events) {
    if (!('activation' in event)) continue;
    const { milestone: id, owner, step, outcome } = event.activation;
    const opening = id === milestone.id && owner === scope.owner && step === first;
    if (opening && outcome.kind === 'completed' && outcome.summary)
      return { original: outcome.summary };
  }
}

/** Keep the first accountable strategy available even when later repairs rewind the cursor. */
function componentStrategy(
  events: readonly TaskEvent[],
  milestone: Milestone,
  capture: Capture,
  scope: StewardScope,
  amendment: ReturnType<typeof amendmentChecks>,
) {
  const flow = capture.components[scope.owner]?.activityFlow;
  if (!flow?.verification) return;
  const first = milestone.steps.find((step) => !step.inapplicable)?.activity;
  const recorded = originalStrategy(events, milestone, first, scope);
  if (recorded) return recorded;
  if (first !== scope.activity) return;
  const family = milestone.contribution ? flow.sequences?.[milestone.contribution] : undefined;
  const after = flow.verification.after;
  return {
    purpose: family?.purpose,
    ...((family ?? flow.verification).regression && {
      regression:
        'During Testing use arc-expect to record a predicted public assertion for replay after self-review. Optional probes are diagnostic and cannot replace that replay or the final candidate checks.',
    }),
    plan: 'Before using tools, identify the public path, implementation approach, dependencies and evidence needed. Include this strategy and your progress in the opening summary. Rewind locally for corrections. Escalate only an invalid strategy or missing authority.',
    after,
    required:
      amendment?.verification ??
      capture.inspectVerification(scope.owner, after).grants.shell.verification,
  };
}

export function predictionRepair(
  task: HostTask,
  milestone: Milestone,
  activity: string,
): Extract<ActivityOutcome, { kind: 'repair' }> | undefined {
  if (!missingPrediction(task, milestone, activity)) return;
  return {
    kind: 'repair' as const,
    activity: 'testing',
    input: stewardInput(task.observations()),
    reason:
      'Record a specific predicted public failure for this behavioral change with arc-expect before implementation.',
    evidence: [],
  };
}
