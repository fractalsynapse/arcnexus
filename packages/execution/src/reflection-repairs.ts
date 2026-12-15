import type { JournalEvent } from '../../coordination/src/index.js';
import type { Contribution } from './reflection-assessment.js';

type Reference = { execution: string; sequence: string };
type Repair = {
  activity: string;
  diagnostic: string;
  attempt: Reference;
  repair: Reference;
  retry?: Reference;
};

/** Keep the full rejected payload in the journal and expose only the recorded diagnostic. */
function diagnostic(record: Record<string, unknown>, actor: Contribution) {
  const step = record.activation as
    { owner?: string; step?: string; outcome?: { kind: string; reason?: string } } | undefined;
  if (
    step?.owner === actor.component &&
    step.step === actor.activity &&
    step.outcome?.kind === 'repair'
  )
    return step.outcome.reason;
  const value = Object.entries(record).find(
    ([field]) =>
      field.endsWith('ResponseRepair') ||
      field === 'reviewerCitationRepair' ||
      field === 'stewardRepair',
  )?.[1];
  if (typeof value === 'string') return value;
  if (
    value &&
    typeof value === 'object' &&
    'diagnostic' in value &&
    typeof value.diagnostic === 'string'
  )
    return value.diagnostic;
}

function activation(frame: JournalEvent) {
  return (frame.observation as { nativeStarted?: Contribution } | null)?.nativeStarted;
}

/** Pair refusals with retries only inside the originating run, milestone and activity. */
export function contributionRepairs(events: readonly JournalEvent[], origin: Contribution) {
  const { component, milestone } = origin;
  const root = events.findLast((frame) => activation(frame)?.activation === origin.activation);
  if (!root) return [];
  const repairs: Repair[] = [];
  const pending = new Map<string, Repair[]>();
  let actor: Contribution | undefined;
  let attempt: Reference | undefined;
  for (const frame of events) {
    if (frame.run !== root.run || frame.taskID !== root.taskID) continue;
    const started = activation(frame);
    const reference = { execution: frame.taskID, sequence: frame.sequence };
    if (started) {
      actor =
        started.component === component && started.milestone === milestone ? started : undefined;
      attempt = reference;
      if (!actor) continue;
      for (const repair of pending.get(actor.activity) ?? []) repair.retry = reference;
      pending.delete(actor.activity);
    } else if (actor && attempt && frame.observation) {
      const message = diagnostic(frame.observation as Record<string, unknown>, actor);
      if (!message) continue;
      const activity = actor.activity;
      const entry = { activity, diagnostic: message, attempt, repair: reference };
      repairs.push(entry);
      pending.set(activity, [...(pending.get(activity) ?? []), entry]);
    }
  }
  return repairs;
}
