import type { Capture } from '../../architecture/src/index.js';

type Request = { id: string; scope?: unknown };

/** Overlap a confined process and its independently declared provider operation only. */
function independent(capture: Capture, left: Request, right?: Request) {
  if (!right || left.scope || right.scope) return false;
  const operation = capture.operations[right.id];
  if (operation?.parallelWith !== left.id || operation.testStack?.action !== 'exec') return false;
  const local = capture.operations[left.id];
  return Boolean(
    local?.command && !local.testStack && local.network === false && operation.network === false,
  );
}

/** Await all started checks before teardown, retaining checklist order even on interruption. */
export async function orderedChecks<T extends Request, R>(
  capture: Capture,
  requests: readonly T[],
  run: (request: T) => Promise<R>,
  stop?: (result: R, request: T) => boolean,
) {
  const results: R[] = [];
  for (let at = 0; at < requests.length;) {
    const start = at;
    const first = requests[at++]!;
    if (independent(capture, first, requests[at])) at++;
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
