import { isDeepStrictEqual } from 'node:util';
import type { StewardCheckFailure } from '../../direction/src/index.js';
import type { HostTask, CommandObservation } from './index.js';
import { verifiedCheck, type CheckScope } from './check.js';
import { testingBoundary, testingFile, type TestingEvent } from './testing-red.js';

interface Evidence extends TestingEvent {
  command?: CommandObservation;
  regressionIntent?: { id: string; scope: CheckScope };
  owner?: string;
  activity?: string;
  edits?: { path: string }[];
  obligation?: { assignment: string; authority: string; criteria: string[] };
  checkExpectationRepair?: { scope: CheckScope; id: string; log: string; redLogs?: string[] };
}

/** Change only the pending expectation. Do not issue credit for the mistaken invocation. */
export async function reconcileTesting(
  task: HostTask,
  scope: CheckScope,
  failure?: StewardCheckFailure,
) {
  if (
    scope.activity !== 'testing' ||
    failure?.expected !== 'pass' ||
    failure.status <= 0 ||
    failure.diagnostic
  )
    return;
  const events = task.observations<Evidence>();
  const index = events.findLastIndex((e) => e.check?.log === failure.log);
  const pending = events[index]?.command;
  if (!pending || pending.command !== failure.id || !eligible(task, events, index, scope.owner))
    return;
  const prior = predictions(task, events, index, scope.owner);
  if (prior.length < 2) return;
  const criteria = events[index]?.obligation?.criteria;
  const regression = await resolvePrediction(scope, pending, prior, criteria);
  if (!regression) return;
  const corrected: CheckScope = { ...scope, expected: 'fail', regression };
  task.note({ checkExpectationRepair: repairRecord(corrected, pending, prior) });
}

async function resolvePrediction(
  scope: CheckScope,
  pending: CommandObservation,
  prior: CommandObservation[],
  criteria?: string[],
) {
  const { reviewPredictions } = await import('../../verification/src/index.js');
  const decision = reviewPredictions(pending, prior, undefined, undefined, criteria);
  if (scope.regression && !decision.prediction)
    throw Error(
      JSON.stringify({ owner: scope.owner, id: pending.command, log: pending.log, decision }),
    );
  if (!scope.regression || isDeepStrictEqual(decision.prediction, scope.regression))
    return decision.prediction;
}

function repairRecord(scope: CheckScope, pending: CommandObservation, prior: CommandObservation[]) {
  const redLogs = prior.map((c) => c.log);
  return {
    scope,
    id: pending.command,
    log: pending.log,
    expected: scope.expected,
    redLog: redLogs[0],
    redLogs,
  };
}

/** Bind the original incorrect expectation to the current accepted work and exact verification routes. */
function eligible(task: HostTask, events: Evidence[], index: number, owner: string) {
  const { check, command, scope, obligation } = events[index]!;
  const boundary = testingBoundary(events, owner);
  return (
    !!boundary &&
    boundary === testingBoundary(events.slice(0, index), owner) &&
    scope?.owner === owner &&
    scope.activity === 'testing' &&
    scope.expected === 'pass' &&
    check &&
    command &&
    !check.prerequisite &&
    !check.diagnostic &&
    check.id === command.command &&
    check.status === command.status &&
    check.log === command.log &&
    isDeepStrictEqual(check.inputs, command.inputs) &&
    obligation?.authority === task.capture.source.revision &&
    command.inputs.authority === obligation.authority &&
    task.capture.components[owner]?.activities.implementation
  );
}

function predictions(task: HostTask, events: Evidence[], index: number, owner: string) {
  const { obligation, check: current } = events[index]!;
  const boundary = testingBoundary(events, owner);
  const testing = task.capture.inspectVerification(owner, 'testing').grants.shell;
  const required = task.capture.inspectVerification(owner, 'implementation').grants.shell
    .verification;
  const route = (id: string) => testing.optionalChecks?.includes(id) && required.includes(id);
  if (!current || !route(current.id)) return [];
  const candidates = new Map<string, CommandObservation>();
  for (let i = index - 1; i >= 0; i--) {
    const event = events[i]!;
    if (
      event.edits?.some(
        (e) =>
          event.owner !== owner ||
          event.activity !== 'testing' ||
          !testingFile(task.capture, owner, e.path),
      )
    )
      break;
    if (!event.check || !route(event.check.id) || candidates.has(event.check.id)) continue;
    const command = prediction(events, i, owner, obligation, boundary);
    if (command) candidates.set(command.command, command);
  }
  return [...candidates.values()];
}

function sameObligation(
  prior: NonNullable<Evidence['obligation']>,
  current: Evidence['obligation'],
) {
  return (
    prior.assignment === current?.assignment &&
    prior.authority === current.authority &&
    isDeepStrictEqual(prior.criteria, current.criteria)
  );
}

function prediction(
  events: Evidence[],
  i: number,
  owner: string,
  obligation: Evidence['obligation'],
  boundary: string | undefined,
) {
  const { check, scope, checkOrigin, obligation: prior } = events[i]!;
  if (
    !check ||
    !prior ||
    !sameObligation(prior, obligation) ||
    scope?.owner !== owner ||
    scope.activity !== 'testing' ||
    scope.expected !== 'fail' ||
    checkOrigin !== 'tool' ||
    !verifiedCheck(check, 'fail') ||
    !prior.criteria.includes(check.regression!.intent) ||
    testingBoundary(events.slice(0, i), owner) !== boundary
  )
    return;
  return corroboration(events.slice(0, i), check, scope);
}

function corroboration(
  events: Evidence[],
  check: NonNullable<Evidence['check']>,
  scope: CheckScope,
) {
  const at = events.findLastIndex((e) => e.command?.log === check.log);
  const command = events[at]?.command;
  const intent = events
    .slice(0, at)
    .findLast((e) => e.regressionIntent?.id === check.id)?.regressionIntent;
  if (
    command &&
    intent?.scope.owner === scope.owner &&
    intent.scope.activity === scope.activity &&
    intent.scope.checkOrigin === 'tool' &&
    isDeepStrictEqual(intent.scope.regression, check.regression) &&
    check.id === command.command &&
    check.status === command.status &&
    isDeepStrictEqual(check.inputs, command.inputs) &&
    isDeepStrictEqual(command.expected, check.regression) &&
    isDeepStrictEqual(scope.regression, check.regression)
  )
    return command;
}

/** Replay only Host-recorded predictions, never actor-supplied lists of exceptions. */
export function predictionRepair(task: HostTask, id: string, scope?: CheckScope) {
  if (scope?.activity !== 'testing' || scope.expected !== 'fail') return;
  const events = task.observations<Evidence>();
  const index = events.findLastIndex(
    ({ checkExpectationRepair: r }) =>
      r?.id === id && r.scope.owner === scope.owner && r.scope.activity === scope.activity,
  );
  const repair = events[index]?.checkExpectationRepair;
  if (!repair?.redLogs) return;
  const at = events.findLastIndex((e) => e.command?.log === repair.log);
  const pending = events[at]?.command;
  if (testingBoundary(events.slice(0, index), scope.owner) !== testingBoundary(events, scope.owner))
    return;
  if (!pending || at >= index) throw Error('Missing original prediction evidence');
  const prior = predictions(task, events, at, scope.owner);
  if (
    !eligible(task, events, at, scope.owner) ||
    !isDeepStrictEqual(
      prior.map((c) => c.log),
      repair.redLogs,
    )
  )
    throw Error('Missing or changed prediction evidence');
  const criteria = events[at]?.obligation?.criteria;
  const regression = repair.scope.regression;
  return { pending, prior, criteria, regression, runtime: task.config.runtime };
}
