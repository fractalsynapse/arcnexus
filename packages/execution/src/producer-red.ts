import { isDeepStrictEqual } from 'node:util';
import { verifiedCheck, type CheckResult, type CheckScope } from './check.js';
import { logDigest, type CommandObservation } from './command-checks.js';
import type { HostTask } from './index.js';
import type { Milestone } from '../../direction/src/index.js';

interface Event {
  supplier?: { milestone: string };
  activation?: { milestone: string; owner: string };
  scope?: CheckScope;
  checkOrigin?: string;
  check?: CheckResult;
  command?: CommandObservation;
}

/** Carry the producer's public assertion as context only, never as supplier gate credit. */
export function producerRegression(task: HostTask, milestone: Milestone, source: string) {
  if (!milestone.checkpointFrom) return;
  const events = task.observations<Event>();
  const link = events.findLastIndex((e) => e.supplier?.milestone === milestone.id);
  if (link < 0) return;
  const prior = events.slice(0, link);
  const at = prior.findLastIndex((e) => e.activation !== undefined);
  const producer = prior[at]?.activation;
  if (!producer || producer.milestone !== milestone.checkpointFrom) return;
  const turn = prior.slice(0, at);
  const start = turn.findLastIndex((e) => e.activation !== undefined);
  const observations = turn.slice(start + 1);
  return regression(task, observations, producer.owner, source);
}
function regression(task: HostTask, observations: Event[], owner: string, source: string) {
  const found = observations.findLastIndex(
    ({ scope, checkOrigin, check }) =>
      scope?.activity === 'testing' &&
      scope.owner === owner &&
      scope.expected === 'fail' &&
      checkOrigin === 'tool' &&
      check &&
      check.inputs?.authority === task.capture.source.revision &&
      check.inputs.source === source &&
      isDeepStrictEqual(check.regression, scope.regression) &&
      verifiedCheck(check, 'fail'),
  );
  const check = observations[found]?.check;
  if (!check) return;
  return confirmed(task, owner, source, check, observations.slice(0, found));
}
function confirmed(
  task: HostTask,
  owner: string,
  source: string,
  check: CheckResult,
  observations: Event[],
) {
  const command = observations.findLast((e) => e.command?.log === check.log)?.command;
  if (
    !command ||
    command.command !== check.id ||
    command.status !== check.status ||
    !isDeepStrictEqual(command.expected, check.regression) ||
    !isDeepStrictEqual(command.inputs, check.inputs)
  )
    return;
  task.restoreArtifact(command.log, command.digest);
  if (logDigest(command.log) !== command.digest) throw new Error('Changed producer evidence');
  return {
    owner,
    source,
    command: check.id,
    log: command.log,
    digest: command.digest,
    regression: check.regression,
  };
}
