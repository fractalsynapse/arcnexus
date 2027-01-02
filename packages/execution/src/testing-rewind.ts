import { assignedNode } from './milestone-workspace.js';
import { existsSync } from 'node:fs';
import type { Plan } from '../../direction/src/index.js';
import type { ActivityCheckpoint, ActivityRepair } from '../../workflow/src/index.js';
import { verifiedCheck, type CheckResult } from './check.js';
import type { HostTask } from './index.js';
import { type StewardScope } from './steward-check.js';

interface Event {
  plan?: Plan;
  position?: { completed: number; activities: Readonly<Record<string, number>> };
  repair?: ActivityRepair;
  activation?: ActivityCheckpoint;
  baseRevision?: string;
  check?: CheckResult;
  scope?: StewardScope;
}

/** Expose prior red only for the same accepted milestone after completed Implementation and a rewind. */
export function retainedTesting(task: HostTask, scope: StewardScope, id?: string) {
  if (scope.activity !== 'testing') return;
  const events = task.observations<Event>();
  const current = events.findLast(({ plan }) => plan)?.plan;
  const position = events.findLast(({ position }) => position)?.position;
  const milestone = assignedNode(current, position?.completed);
  if (!milestone || milestone.owner !== scope.owner) return;
  const repair = events.findLast(({ repair }) => repair?.milestone === milestone.id)?.repair;
  const completed = implemented(task, events, milestone.id, scope.owner, id);
  if (!repair || completed < 0 || position?.activities[milestone.id] !== 1) return;
  const earlier = events.slice(0, completed);
  const red = earlier.findLastIndex(
    (event, index) =>
      Boolean(event.check) &&
      matchingRed(task, event, earlier.slice(0, index), scope, milestone, id),
  );
  if (red < 0) return;
  const check = earlier[red]!.check!;
  return completedRed(task, earlier.slice(red + 1), events[completed]!.activation!, check);
}

/** Bind the negative observation to original acceptance, captured authority and the actual command. */
function matchingRed(
  task: HostTask,
  event: Event,
  before: Event[],
  scope: StewardScope,
  milestone: Plan['milestones'][number],
  id?: string,
) {
  if (!negativeCheck(task, event, scope, id)) return false;
  const check = event.check!;
  if (!sameAuthority(task, before, milestone)) return false;
  try {
    const { shell } = task.capture.inspect(scope.owner, scope.activity).grants;
    return (
      [...shell.verification, ...(shell.optionalChecks ?? [])].includes(check.id) &&
      [check.command, ...check.args].join(' ') === check.id
    );
  } catch {
    return false;
  }
}

/** Require the same goal acceptance and captured architecture as the original negative observation. */
function sameAuthority(task: HostTask, before: Event[], milestone: Plan['milestones'][number]) {
  const base = before.findLast(({ baseRevision }) => baseRevision)?.baseRevision;
  if (!base || base !== task.capture.source.revision) return false;
  const original = before
    .findLast(({ plan }) => plan)
    ?.plan?.milestones.find(({ id }) => id === milestone.id);
  return (
    original?.owner === milestone.owner &&
    JSON.stringify(original.criteria) === JSON.stringify(milestone.criteria)
  );
}

/** Locate actual completed Implementation, rather than infer it from a repaired cursor. */
function implemented(
  task: HostTask,
  events: Event[],
  milestone: string,
  owner: string,
  id?: string,
) {
  const passed = new Set(
    events.flatMap(({ check, scope }) =>
      scope?.owner === owner &&
      scope.activity === 'implementation' &&
      scope.expected === 'pass' &&
      check?.status === 0 &&
      !check.prerequisite &&
      !check.diagnostic &&
      (!id || check.id === id) &&
      logAvailable(task, check.log)
        ? [check.log]
        : [],
    ),
  );
  return events.findLastIndex(
    ({ activation }) =>
      activation?.milestone === milestone &&
      activation.owner === owner &&
      activation.step === 'implementation' &&
      activation.outcome.kind === 'completed' &&
      activation.outcome.evidence.some((log) => passed.has(log)),
  );
}

/** Associate actual initial red with the completed Testing activation that supplied it. */
function completedRed(
  task: HostTask,
  events: Event[],
  implementation: ActivityCheckpoint,
  check: CheckResult,
) {
  const { milestone, owner } = implementation;
  const green = implementationGreen(task, events, implementation, check);
  const tested = events.some(
    ({ activation }) =>
      activation?.milestone === milestone &&
      activation.owner === owner &&
      activation.step === 'testing' &&
      activation.outcome.kind === 'completed' &&
      activation.outcome.evidence.includes(check.log),
  );
  return tested && green
    ? {
        milestone,
        id: check.id,
        redLog: check.log,
        greenLog: green.log,
        completedImplementation: true,
      }
    : undefined;
}

/** Require the completed Implementation receipt to cite a matching actual passing operation. */
function implementationGreen(
  task: HostTask,
  events: Event[],
  implementation: ActivityCheckpoint,
  check: CheckResult,
) {
  return events.findLast(
    ({ check: result, scope }) =>
      scope?.owner === implementation.owner &&
      scope.activity === 'implementation' &&
      scope.expected === 'pass' &&
      result?.id === check.id &&
      result.status === 0 &&
      !result.prerequisite &&
      !result.diagnostic &&
      result.command === check.command &&
      JSON.stringify(result.args) === JSON.stringify(check.args) &&
      logAvailable(task, result.log) &&
      implementation.outcome.evidence.includes(result.log),
  )?.check;
}

/** Exclude unavailable prerequisites, missing logs and another operation or owner's observations. */
function negativeCheck(task: HostTask, event: Event, scope: StewardScope, id?: string) {
  const check = event.check;
  return (
    check &&
    verifiedCheck(check, 'fail') &&
    typeof check.status === 'number' &&
    check.status > 0 &&
    event.scope?.owner === scope.owner &&
    event.scope.activity === 'testing' &&
    event.scope.expected === 'fail' &&
    (!id || check.id === id) &&
    logAvailable(task, check.log)
  );
}

function logAvailable(task: HostTask, path: string) {
  return existsSync(path) || task.journal.hasArtifact(path);
}
