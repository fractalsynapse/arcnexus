import type { ActivityAuthority, Capture } from '../../architecture/src/index.js';

type Request = { id: string; scope?: unknown };

/** Overlap a confined process and its independently declared provider operation only. */
function independent(capture: Capture, left: Request, right?: Request) {
  if (!right || left.scope || right.scope) return false;
  return capture.inspectChecks('acceptance').parallelWith?.[right.id] === left.id;
}

/** Resolve stage membership and overlap exclusively from the captured project policy. */
export function orderedStageChecks<R>(
  authority: ActivityAuthority,
  stage: Parameters<ActivityAuthority['inspectChecks']>[0],
  run: (command: string) => Promise<R>,
  stop?: (result: R, command: string) => boolean,
) {
  const { shell, parallelWith } = authority.inspectChecks(stage);
  return schedule(shell.verification, (left, right) => parallelWith?.[right] === left, run, stop);
}

export async function orderedChecks<T extends Request, R>(
  capture: Capture,
  requests: readonly T[],
  run: (request: T) => Promise<R>,
  stop?: (result: R, request: T) => boolean,
) {
  return schedule(requests, (left, right) => independent(capture, left, right), run, stop);
}

/** Await all started checks before teardown, retaining checklist order even on interruption. */
export async function schedule<T, R>(
  requests: readonly T[],
  overlap: (left: T, right: T) => boolean,
  run: (request: T) => Promise<R>,
  stop?: (result: R, request: T) => boolean,
) {
  const results: R[] = [];
  for (let at = 0; at < requests.length;) {
    const start = at;
    const first = requests[at++]!;
    if (at < requests.length && overlap(first, requests[at]!)) at++;
    const group = requests.slice(start, at);
    const outcomes = await Promise.allSettled(group.map(async (request) => run(request)));
    let halted = false;
    for (const [index, outcome] of outcomes.entries()) {
      if (outcome.status === 'rejected') throw outcome.reason;
      results.push(outcome.value);
      if (stop?.(outcome.value, group[index]!)) halted = true;
    }
    if (halted) break;
  }
  return results;
}
