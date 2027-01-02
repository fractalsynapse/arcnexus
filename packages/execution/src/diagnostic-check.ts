import type { Capture } from '../../architecture/src/index.js';
import type { CheckScope } from './check.js';
import type { ObligationFact } from './obligation.js';

/** Scope plain development probes to sequence activities with an explicit optional grant. */
export function investigativeCommand(
  capture: Capture,
  scope: Pick<CheckScope<string>, 'owner' | 'activity'>,
  id: string,
) {
  const { owner, activity } = scope;
  const component = capture.components[owner];
  if (!component?.activityFlow?.verification || !component.activities[activity]) return false;
  const { shell } = capture.inspectVerification(owner, activity).grants;
  return !!shell.optionalChecks?.includes(id) && !shell.verification.includes(id);
}

/** Older interactive calls stored the command and its check together. Formal checks have separate proof. */
export function investigation(event: ObligationFact, capture?: Capture) {
  const { command, check, scope, obligation } = event;
  if (!command) return false;
  if (command.diagnosticOnly) return true;
  return !!(
    capture &&
    check &&
    scope?.expected === 'pass' &&
    !scope.regression &&
    !event.checkOrigin &&
    !event.activityVerification &&
    !scope.activityVerification &&
    obligation?.authority === capture.source.revision &&
    command.inputs?.authority === obligation.authority &&
    check.id === command.command &&
    check.log === command.log &&
    check.status === command.status &&
    investigativeCommand(capture, scope, check.id)
  );
}
