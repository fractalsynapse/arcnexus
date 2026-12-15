import { catalogRoot, catalogDirectory } from '../../architecture/src/catalog-paths.js';
import { architectureReviewLabel } from '../../architecture/src/review.js';
import { improvementRecord, type ImprovementRecord } from '../../architecture/src/improvement.js';
import type { JournalEvent } from './journal-types.js';
import { RunMeasurements } from './measurements.js';

type Actor = { activity: string; component: string };
type Origin = { origin: { activation: string } };
type RecordFields = {
  architectureExecution?: { revision: string; architect?: Actor; mode?: string };
  architectureOptimization?: unknown;
  architectureDecision?: { id: string; action: string; baseline: string };
  architectureDelivery?: string;
  architectureWrite?: { id: string; path: string };
  architectureResponseRepair?: unknown;
  verdict?: { kind: string };
  candidate?: { digest: string };
  protectedStagingVerified?: { parent: string; tree: string; commit: string };
  outcome?: { kind: string; reason?: string; commit?: string };
  nativeStarted?: Actor & { activation: string };
  nativeEvent?: { activation: string };
  nativeFinished?: { activation: string };
  operation?: Actor & { phase: string; name: string; source: string; readPath?: string };
  reflectionPending?: Origin;
  reflectionCompleted?: string;
  reflectionFailure?: Origin;
  reflectionRepair?: unknown;
  stewardProposals?: { id: string }[];
  hostRuntime?: { image: string };
};
type Frame = JournalEvent & { observation: RecordFields };

function accounting(events: Frame[], execution: string, now: number) {
  const measurements = new RunMeasurements();
  for (const frame of events)
    measurements.accept(frame.taskID === execution ? { ...frame, parent: undefined } : frame);
  return summarize(measurements.snapshot(now));
}

function uncached({
  input_tokens: input,
  cached_input_tokens: cached,
}: ReturnType<RunMeasurements['snapshot']>['usage']) {
  return input.reported !== null &&
    cached.reported !== null &&
    !input.missingTurns &&
    !cached.missingTurns &&
    cached.reported <= input.reported
    ? input.reported - cached.reported
    : null;
}

function summarize(snapshot: ReturnType<RunMeasurements['snapshot']>) {
  const { usage, profiles, nativeElapsedMs, processingElapsedMs, cost } = snapshot;
  const { input_tokens: input, cached_input_tokens: cached, output_tokens: output } = usage;

  return {
    nativeMs: profiles.length && nativeElapsedMs !== null ? Math.round(nativeElapsedMs) : null,
    processingMs: processingElapsedMs,
    input: input.reported,
    cachedInput: cached.reported,
    cache: snapshot.cache,
    output: output.reported,
    uncachedInput: uncached(usage),
    transitions: snapshot.transitions,
    missingUsage: profiles.reduce((n, p) => n + p.activationsWithoutUsage, 0),
    incomplete: profiles.reduce((n, p) => n + p.incompleteActivations + p.activeActivations, 0),
    missingCounters: input.missingTurns + cached.missingTurns + output.missingTurns,
    profiles: profiles.map(({ model, reasoning, profile, activations }) => ({
      model,
      reasoning,
      profile,
      activations,
    })),
    cost: cost.estimate,
    ...(cost.basis ? { costBasis: cost.basis } : {}),
  };
}

function reflection(events: Frame[]) {
  const eligible = new Set<string>(),
    completed = new Set<string>(),
    failed = new Set<string>(),
    proposals = new Set<string>();
  let repairs = 0;
  for (const { observation: item } of events) {
    if (item.reflectionPending?.origin) eligible.add(item.reflectionPending.origin.activation);
    if (item.reflectionCompleted) completed.add(item.reflectionCompleted);
    if (item.reflectionFailure?.origin) failed.add(item.reflectionFailure.origin.activation);
    if (item.reflectionRepair) repairs++;
    for (const proposal of item.stewardProposals ?? []) proposals.add(proposal.id);
  }
  return {
    eligible: eligible.size,
    completed: completed.size,
    failed: failed.size,
    unresolvedFailures: [...failed].filter((id) => !completed.has(id)).length,
    repairs,
    proposals: proposals.size,
  };
}

function updating(root: Frame[], actor: Actor | undefined) {
  const activations = new Set<string>();
  const matches = (a?: Actor) =>
    a && actor && a.activity === actor.activity && a.component === actor.component;
  const selected: Frame[] = [];
  for (const event of root) {
    const item = event.observation;
    if (item.architectureOptimization || item.reflectionPending) break;
    if (item.nativeStarted && matches(item.nativeStarted))
      activations.add(item.nativeStarted.activation);
    const native = item.nativeStarted ?? item.nativeEvent ?? item.nativeFinished;
    if (
      (native && activations.has(native.activation)) ||
      matches(item.operation) ||
      item.outcome ||
      item.architectureResponseRepair
    )
      selected.push(event);
  }
  return selected;
}

function directReads(events: Frame[], paths: Map<string, string>) {
  const read = new Set<string>();
  let missing = 0;
  for (const {
    observation: { operation },
  } of events) {
    if (operation?.phase !== 'completed' || operation.name !== 'read-file') continue;
    const path = operation.readPath ?? paths.get(operation.source);
    if (path) read.add(path);
    else missing++;
  }
  return {
    filesRead: read.size,
    componentFilesRead: [...read].filter(
      (path) => path.startsWith(catalogDirectory('components') + '/') && path.endsWith('.yaml'),
    ).length,
    missingReads: missing,
  };
}

function assessment(record?: ImprovementRecord) {
  if (!record) return null;
  const { coverage, componentCount, findings, mode, proposal } = record;
  const cited = coverage.filter((c) => c.source?.some((s) => s.path.startsWith(catalogRoot + '/')));
  return {
    mode,
    catalog: componentCount,
    assessed: new Set(coverage.map((c) => c.component)).size,
    citingGuides: new Set(cited.map((c) => c.component)).size,
    decisions: findings.length,
    addressed: findings.filter((f) => f.decision === 'address').length,
    proposedFiles: new Set(proposal?.paths).size,
    comparisons: findings.flatMap((f) =>
      f.decision === 'observe' ? [{ key: f.key, result: f.comparison.result }] : [],
    ),
  };
}

function landing(events: Frame[], record: ImprovementRecord | undefined, commit?: string) {
  const proposal = record?.proposal;
  if (!proposal || !commit) return;
  const approved = events.findIndex(
    ({ observation: { architectureDecision: d } }) =>
      d?.id === proposal.id && d.baseline === record.revision && d.action === 'approve',
  );
  if (approved < 0) return;
  const writes = new Set<string>();
  const accepted = new Set<string>();
  let delivery = false;
  for (const frame of events.slice(approved)) {
    const { architectureDelivery, architectureWrite } = frame.observation;
    const v = frame.observation.protectedStagingVerified;
    const { verdict, candidate } = frame.observation;
    if (architectureDelivery === proposal.id) delivery = true;
    if (architectureWrite?.id === proposal.id) writes.add(architectureWrite.path);
    if (verdict?.kind === 'accepted' && candidate) accepted.add(candidate.digest);
    if (
      delivery &&
      v?.commit === commit &&
      v.parent === record.revision &&
      accepted.has(v.tree) &&
      proposal.paths.every((p) => writes.has(p))
    )
      return frame;
  }
}

function delta(start?: string | null, end?: string | null) {
  return start && end ? Date.parse(end) - Date.parse(start) : null;
}

function reviewWait(outcome: RecordFields['outcome']) {
  return outcome?.kind === 'blocked' && outcome.reason === architectureReviewLabel + '.';
}

function timing(root: Frame[], verified?: Frame) {
  const start = root[0]?.timestamp;
  let firstGate: string | null = null,
    waiting: string | null = null,
    wait = 0,
    decision: string | null = null;
  for (const {
    timestamp,
    observation: { outcome, architectureDecision },
  } of root) {
    if (reviewWait(outcome)) {
      firstGate ??= timestamp;
      waiting ??= timestamp;
    }
    if (architectureDecision && waiting && timestamp) {
      wait += Date.parse(timestamp) - Date.parse(waiting);
      decision = timestamp;
      waiting = null;
    }
  }
  const elapsed = delta(start, verified?.timestamp);
  return {
    toFirstGateMs: delta(start, firstGate),
    approvalWaitMs: waiting || !decision ? null : wait,
    decisionToVerifiedMs: delta(decision, verified?.timestamp),
    activeToVerifiedMs: elapsed === null || waiting ? null : elapsed - wait,
    elapsedMs: delta(start, root.at(-1)?.timestamp),
  };
}

/** Replay one execution and its original child observations at the retained journal boundary. */
export function architectScorecard(
  timeline: JournalEvent[],
  execution: string,
  paths = new Map<string, string>(),
) {
  const events = timeline.filter(
    (e) => e.observation && typeof e.observation === 'object',
  ) as Frame[];
  return project(events, execution, paths);
}

function project(events: Frame[], execution: string, paths: Map<string, string>) {
  const root = events.filter((e) => e.taskID === execution);
  const last = root.at(-1);
  const now = last?.timestamp ? Date.parse(last.timestamp) : 0;
  const marker = root.find((e) => e.observation.architectureExecution)?.observation
    .architectureExecution;
  const report = root.findLast((e) => e.observation.architectureOptimization);
  const record = improvementRecord.safeParse(report?.observation.architectureOptimization).data;
  const result = last?.observation.outcome;
  const verified = landing(events, record, result?.kind === 'merged' ? result.commit : undefined);
  return {
    version: 1 as const,
    execution,
    revision: record?.revision ?? marker?.revision ?? null,
    images: images(events),
    actor: marker?.architect ?? null,
    mode: marker?.mode ?? record?.mode ?? null,
    outcome: result?.kind ?? null,
    reviewPending: reviewWait(result),
    attempts: new Set(root.map((e) => e.run)).size,
    assessmentSequence: report?.sequence ?? null,
    assessment: assessment(record),
    adoption: adoption(record, verified),
    timing: timing(root, verified),
    updating: updatingMetrics(root, marker?.architect, execution, paths),
    receipt: accounting(events, execution, now),
    reflection: reflection(events),
    delivery: delivery(record, verified),
  };
}

export type ArchitectScorecard = ReturnType<typeof architectScorecard>;

function images(events: Frame[]) {
  return [
    ...new Set(
      events.flatMap(({ observation }) =>
        observation.hostRuntime?.image ? [observation.hostRuntime.image] : [],
      ),
    ),
  ];
}

function updatingMetrics(
  root: Frame[],
  binding: Actor | undefined,
  execution: string,
  paths: Map<string, string>,
) {
  const actor = binding ?? root.find((e) => e.observation.nativeStarted)?.observation.nativeStarted;
  const turns = updating(root, actor);
  const last = turns.at(-1)?.timestamp;
  const now = last ? Date.parse(last) : 0;
  return {
    ...accounting(turns, execution, now),
    ...directReads(turns, paths),
    repairs: turns.filter((e) => e.observation.architectureResponseRepair).length,
  };
}

function delivery(record?: ImprovementRecord, verified?: Frame) {
  return {
    proposal: record?.proposal?.id ?? null,
    verifiedFiles: verified ? new Set(record?.proposal?.paths).size : null,
    commit: verified?.observation.protectedStagingVerified?.commit ?? null,
    sequence: verified?.sequence ?? null,
  };
}

/** Count verified addressed decisions separately from drafts or subsequent behavioral proof. */
function adoption(record: ImprovementRecord | undefined, verified: Frame | undefined) {
  const addressed = record?.findings.filter((f) => f.decision === 'address') ?? [];
  return {
    proposed: addressed.map((f) => f.key),
    verified: verified ? addressed.map((f) => f.key) : [],
    effects:
      record?.findings.flatMap((f) =>
        f.decision === 'observe' ? [{ key: f.key, ...f.comparison }] : [],
      ) ?? [],
  };
}
