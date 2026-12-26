import { verificationShell, type StewardScope } from './steward-check.js';
import type { Capture } from '../../architecture/src/index.js';
import type { Milestone } from '../../direction/src/index.js';
import type { TaskEvent } from '../../workflow/src/index.js';

/** Project the canonical cursor so earlier repair findings cannot masquerade as unfinished work. */
export function stewardProgress(
  events: readonly TaskEvent[],
  milestone: Milestone,
  capture: Capture,
  scope: StewardScope,
) {
  const completedActivities = completedSteps(events, milestone);
  const repairs = events.flatMap((event) =>
    'position' in event && event.repair?.milestone === milestone.id ? [event.repair] : [],
  );
  const repair = repairs.at(-1);
  const originatingFinding = repairs[0];
  return {
    ...verificationPlan(capture, milestone, scope),
    completedActivities,
    lastCheckpoint: lastCheckpoint(events, milestone, completedActivities.at(-1)),
    previouslyCompletedActivities: previousCompletion(events, milestone),
    ...(repair
      ? {
          localRepair: {
            ...repair,
            ...(originatingFinding && !sameFinding(originatingFinding, repair)
              ? { originatingFinding }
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
function verificationPlan(capture: Capture, milestone: Milestone, scope: StewardScope) {
  const shell = verificationShell(capture, scope);
  const automatic = shell?.verification;
  return {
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
    completionPlan:
      shell && automatic?.length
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
        : undefined,
  };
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
