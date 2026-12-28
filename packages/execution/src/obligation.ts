import type { Capture } from '../../architecture/src/index.js';
import { investigation } from './diagnostic-check.js';
import { assignedNode } from './milestone-workspace.js';
import type { Plan, Feedback } from '../../direction/src/index.js';
import type { CheckScope, CheckResult } from './check.js';

import { correctedRoute } from './testing-red.js';
import type { HostTask } from './index.js';
import { verifiedCheck } from './check.js';

export interface ObligationFact {
  command?: import('./command-checks.js').CommandObservation;
  regressionReplay?: {
    milestone: string;
    owner: string;
    command: string;
    log: string;
    matched: boolean;
  };
  scope?: CheckScope;
  checkOrigin?: CheckScope['checkOrigin'];
  plan?: Plan;
  position?: { completed: number };
  feedback?: Feedback;
  check?: CheckResult;
  activityVerification?: CheckScope['activityVerification'];
  checkExpectationRepair?: unknown;
  obligation?: { assignment: string; authority: string; criteria: string[] };
}

/** Resolve legacy observations against their own historical cursor, never a later ordering. */
export function obligationHistory(
  history: readonly unknown[],
  scope: CheckScope,
  capture?: Capture,
) {
  const events = history as readonly ObligationFact[];
  const current = assignment(events, scope);
  const overlays = failedOverlays(events, scope);

  let plan: Plan | undefined;
  let completed = 0;
  return events.filter((event) => {
    plan = event.plan ?? plan;
    completed = event.position?.completed ?? completed;
    if (investigation(event, capture) || overlays.has(event)) return false;
    if (!current) return true;
    if (event.feedback?.kind === 'supplier') return event.feedback.requester === current.id;
    if (!event.check && !event.checkExpectationRepair) return true;
    const id =
      event.obligation?.assignment ??
      event.activityVerification?.milestone ??
      plan?.milestones[completed]?.id;
    return id === current.id;
  });
}

/** Commit the supersession with the confirming Host proof. Later adoptions cannot undo it. */
export function bindObligation(task: HostTask, event: Parameters<HostTask['note']>[0]) {
  if (!('check' in event)) return event;
  const fact = event as ObligationFact;
  const { scope, check, activityVerification } = fact;
  if (!scope || !check) return event;
  const history = task.history();
  const current = assignment(history as readonly ObligationFact[], {
    ...scope,
    activityVerification,
  });
  if (current?.owner !== scope.owner) return event;
  const retired =
    fact.checkOrigin === 'tool' && scope.expected === 'fail' && verifiedCheck(check, 'fail')
      ? retirements(task, scope, fact)
      : undefined;
  return {
    ...event,
    obligation: {
      assignment: current.id,
      authority: task.capture.source.revision,
      criteria: current.criteria.map((c) => c.id),
      retired,
    },
  };
}

function retirements(task: HostTask, scope: CheckScope, fact: ObligationFact) {
  const events = obligationHistory(task.history(), scope, task.capture);
  const proof = [...events, fact];
  return events.flatMap(({ check }) => {
    if (
      !check ||
      check.status !== fact.check?.status ||
      typeof check.status !== 'number' ||
      !check.diagnostic
    )
      return [];
    const pending = {
      id: check.id,
      expected: 'fail' as const,
      status: check.status,
      log: check.log,
    };
    return correctedRoute(task.capture, proof, scope.owner, pending)
      ? [{ id: check.id, log: check.log }]
      : [];
  });
}

/** Only the protected application path may change bytes in an amendment-only contribution. */
export function amendmentOnly(task: HostTask, owner: string) {
  const current = assignment(task.history() as readonly ObligationFact[], { owner, activity: '' });
  if (current?.owner !== owner || !current.contribution) return false;
  return (
    task.capture.components[owner]?.activityFlow?.sequences?.[current.contribution]
      ?.contractOnly === true
  );
}

function assignment(events: readonly ObligationFact[], scope: CheckScope) {
  const plan = events.findLast((e) => e.plan)?.plan;
  const id = scope.activityVerification?.milestone;
  const position = events.findLast((e) => e.position)?.position;
  return assignedNode(plan, position?.completed, id);
}

/** Detached historical failures belong to the next review replay, never to candidate completion. */
function failedOverlays(events: readonly ObligationFact[], scope: CheckScope) {
  const overlays = new Set<ObligationFact>();
  if (scope.activity !== 'testing') return overlays;
  const checks = new Map<string, ObligationFact>();
  for (const fact of events) {
    if (fact.check && fact.scope?.expected === 'fail' && !fact.checkOrigin)
      checks.set(fact.check.log, fact);
    const replay = fact.regressionReplay;
    if (!replay || replay.matched !== false || replay.owner !== scope.owner) continue;
    const previous = checks.get(replay.log);
    if (
      previous?.obligation?.assignment === replay.milestone &&
      previous.scope?.owner === replay.owner &&
      previous.scope.activity === 'testing' &&
      previous.check?.id === replay.command
    )
      overlays.add(previous);
  }
  return overlays;
}
