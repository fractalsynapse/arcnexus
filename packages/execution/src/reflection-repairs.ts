import { z } from 'zod';
import { summarizeComponents, type JournalEvent } from '../../coordination/src/index.js';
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

/** Restrict attribution to this contribution, including its earlier activations. */
function scopedEvents(events: readonly JournalEvent[], origin: Contribution) {
  const root = events.findLast((frame) => activation(frame)?.activation === origin.activation);
  if (!root) return [];
  const branch = (frame: JournalEvent) =>
    (frame.observation as { contributionBranch?: string } | null)?.contributionBranch;
  const own = branch(root);
  if (own) return events.filter((frame) => frame.taskID === root.taskID && branch(frame) === own);
  let include = false;
  return events.filter((frame) => {
    if (frame.run !== root.run || frame.taskID !== root.taskID) return false;
    const actor = activation(frame);
    if (actor)
      include = actor.component === origin.component && actor.milestone === origin.milestone;
    return include;
  });
}

function repairsFor(events: readonly JournalEvent[]) {
  const repairs: Repair[] = [];
  const pending = new Map<string, Repair[]>();
  let actor: Contribution | undefined;
  let attempt: Reference | undefined;
  for (const frame of events) {
    const started = activation(frame);
    const reference = { execution: frame.taskID, sequence: frame.sequence };
    if (started) {
      actor = started;
      attempt = reference;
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

type Operation = {
  component: string;
  activity: string;
  phase: string;
  name: string;
  call: string;
  source?: string;
  readPath?: string;
  refusal?: string;
};

type ReadArtifact = (path: string) => Buffer | undefined;
const lookup = z.object({
  call: z.string(),
  name: z.string(),
  phase: z.literal('started'),
  args: z.object({
    action: z.string(),
    input: z
      .object({ execution: z.string().optional(), sequence: z.string().optional() })
      .optional(),
  }),
});

/** Project only lookup identifiers from the matching request. Never inject arbitrary tool arguments. */
function lookupArguments(op: Operation, source: string | undefined, read: ReadArtifact) {
  if (!source) return;
  const bytes = read(source);
  if (!bytes) return;
  try {
    const value = lookup.safeParse(JSON.parse(bytes.toString('utf8'))).data;
    if (value?.call === op.call && value.name === op.name) return value.args;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

function artifactReference(frame: JournalEvent) {
  return (frame.observation as { artifact?: string } | null)?.artifact;
}

/** Index evidence by call identity. Repeated paths alone do not imply matching bytes. */
function operationProfile(
  events: readonly JournalEvent[],
  component: string,
  activity: string,
  read: ReadArtifact,
) {
  const starts = new Map<string, { sequence: string; source?: string }>();
  const artifacts = new Set(events.map(artifactReference));
  const results: { sequence: string; op: Operation }[] = [];
  const refusals = [];
  for (const { observation, sequence } of events) {
    const op = (observation as { operation?: Operation } | null)?.operation;
    if (op?.component !== component || op.activity !== activity) continue;
    const { call, name, phase } = op;
    if (phase === 'started')
      starts.set(call, { sequence, source: artifacts.has(op.source) ? op.source : undefined });
    if (phase === 'refused') {
      const start = starts.get(call);
      refusals.push({
        name,
        request: start?.sequence,
        sequence,
        reason: op.refusal,
        arguments: lookupArguments(op, start?.source, read),
      });
    }
    if (phase === 'completed') results.push({ sequence, op });
  }
  return { ...completedOperations(results), refusals };
}

function completedOperations(results: { sequence: string; op: Operation }[]) {
  const reads = new Map<string, string[]>();
  const completed = new Map<string, number>();
  for (const {
    sequence,
    op: { name, readPath },
  } of results) {
    completed.set(name, (completed.get(name) ?? 0) + 1);
    if (readPath) {
      const group = reads.get(readPath) ?? [];
      group.push(sequence);
      reads.set(readPath, group);
    }
  }
  const repeatedReads = Array.from(reads).flatMap(([path, sequences]) =>
    sequences.length > 1 ? [{ path, sequences }] : [],
  );
  return { completed: Object.fromEntries(completed), repeatedReads };
}

/** Give Reflection local decision points without embedding full operation payloads. */
export function contributionHistory(
  events: readonly JournalEvent[],
  origin: Contribution,
  read: ReadArtifact,
) {
  const scoped = scopedEvents(events, origin);
  const { component } = origin;
  const rows = summarizeComponents(scoped, { component, groupBy: 'activity' }).components;
  const executionProfile = rows.flatMap(
    ({ activity, activations, nativeElapsedMs, tokens, evidence, failedActivations }) =>
      activity && activations
        ? [
            {
              activity,
              activations,
              failedActivations,
              nativeElapsedMs,
              tokens,
              evidence,
              ...operationProfile(scoped, component, activity, read),
            },
          ]
        : [],
  );
  return { repairs: repairsFor(scoped), executionProfile };
}
