import type { ArchitectureProposal } from '../../architecture/src/index.js';
import { unifiedDiff } from '../../foundation/src/index.js';
import { improvementRecord } from '../../architecture/src/improvement.js';
import {
  summarizeAssessment,
  summarizeComponents,
  type JournalEvent,
  type StagingLanding,
} from '../../coordination/src/index.js';
import type { HostTask } from './index.js';

export type Contribution = {
  activation: string;
  component: string;
  activity: string;
  milestone?: string;
  profile?: string;
  model?: string;
  reasoning?: string;
};

/** Give an authorized Reflection the retained report and comparable prior effort. */
export async function reflectionAssessment(
  task: HostTask,
  origin: Contribution,
  activity: string,
  outcome: string,
) {
  const { component } = origin;
  if (!canCompareAssessments(task, origin, activity)) return;
  const events = task.journal.timeline();
  const recorded = recordedAssessment(events, origin);
  if (!recorded) return;
  const { frame, report, start } = recorded;
  const selection = { component, activity: origin.activity, execution: frame.taskID };
  const { components } = summarizeComponents(events, { ...selection, through: frame.sequence });
  const source = { execution: frame.taskID, sequence: frame.sequence };
  const assessment = summarizeAssessment(source, report);
  const delivery = outcome === 'merged' ? mergedChange(events, recorded) : undefined;
  return {
    current: { assessment, effort: components[0] ?? null, delivery },
    previous: await previousAssessment(task, origin, report, start.sequence),
  };
}

function recordedAssessment(events: readonly JournalEvent[], origin: Contribution) {
  type Observation = { nativeStarted?: Contribution; architectureOptimization?: unknown };
  const start = events.find(
    ({ observation }) =>
      (observation as Observation | null)?.nativeStarted?.activation === origin.activation,
  );
  if (!start) return;
  const frame = events.findLast(
    ({ observation, run, sequence }) =>
      run === start.run &&
      BigInt(sequence) > BigInt(start.sequence) &&
      (observation as Observation | null)?.architectureOptimization,
  );
  if (!frame) return;
  const report = improvementRecord.safeParse(
    (frame.observation as Observation).architectureOptimization,
  ).data;
  if (report) return { start, frame, report };
}

type DeliveryEvent = {
  protectedStagingVerified?: StagingLanding;
  architectureProposal?: { proposal: ArchitectureProposal };
  architectureDecision?: { id: string; baseline: string; action: string };
  architectureDelivery?: string;
  reflectionOutcome?: { kind: string; commit?: string };
};

/** Attribute only the verified result of this execution, never its approval baseline. */
export function verifiedLanding(task: HostTask, outcome: string) {
  if (outcome !== 'merged') return;
  const events = task.journal.timeline().filter((event) => event.taskID === task.taskID);
  const recorded = (event: JournalEvent) => event.observation as DeliveryEvent | null;
  const end = events.findLastIndex((event) => recorded(event)?.reflectionOutcome);
  if (end < 0) return;
  const result = recorded(events[end]!)!.reflectionOutcome!;
  if (result.kind !== 'merged' || !result.commit) return;
  const proof = events.slice(0, end).findLast((event) => recorded(event)?.protectedStagingVerified);
  if (!proof) return;
  const { commit, parent, tree, target } = recorded(proof)!.protectedStagingVerified!;
  if (commit !== result.commit) return;
  return { execution: proof.taskID, sequence: proof.sequence, commit, parent, tree, target };
}

function deliveryFrames(events: readonly JournalEvent[], frame: JournalEvent) {
  const tail = events.slice(events.indexOf(frame) + 1).filter((e) => e.taskID === frame.taskID);
  const latest = (key: keyof DeliveryEvent) =>
    tail.findLast((e) => (e.observation as DeliveryEvent | null)?.[key]);
  const approved = latest('architectureDecision');
  const delivered = latest('architectureDelivery');
  const merged = latest('reflectionOutcome');
  if (
    !approved ||
    !delivered ||
    !merged ||
    tail.indexOf(approved) > tail.indexOf(delivered) ||
    tail.indexOf(delivered) >= tail.indexOf(merged)
  )
    return;
  return { approved, delivered, merged };
}

type RecordedAssessment = NonNullable<ReturnType<typeof recordedAssessment>>;

/** Link the parent conclusion to the approved bytes without replacing captured authority. */
function mergedChange(events: readonly JournalEvent[], { frame, report }: RecordedAssessment) {
  const proposal = (frame.observation as DeliveryEvent).architectureProposal?.proposal;
  if (!proposal || proposal.id !== report.proposal?.id || proposal.baseline !== report.revision)
    return;
  const progress = deliveryFrames(events, frame);
  if (!progress) return;
  const { approved, delivered, merged } = progress;
  const choice = (approved.observation as DeliveryEvent).architectureDecision!;
  const id = (delivered.observation as DeliveryEvent).architectureDelivery;
  const result = (merged.observation as DeliveryEvent).reflectionOutcome!;
  if (
    choice.action !== 'approve' ||
    choice.id !== proposal.id ||
    choice.baseline !== proposal.baseline ||
    id !== proposal.id ||
    result.kind !== 'merged' ||
    !result.commit
  )
    return;
  return {
    proposal: id,
    approval: approved.sequence,
    delivery: delivered.sequence,
    sequence: merged.sequence,
    commit: result.commit,
    diff: proposal.files.map(unifiedDiff).join('\n\n') + '\n',
  };
}

async function previousAssessment(
  task: HostTask,
  { component, activity, profile, model, reasoning }: Contribution,
  { mode, revision }: { mode: string; revision: string },
  before: string,
) {
  const history = task.journal.projectHistory;
  if (mode !== 'general' || !history || !profile || !model || !reasoning) return null;
  try {
    return await history('comparable-assessment', {
      component,
      activity,
      profile,
      model,
      reasoning,
      revision,
      before,
      execution: task.taskID,
    });
  } catch (error) {
    return { unavailable: error instanceof Error ? error.message : String(error) };
  }
}

function canCompareAssessments(task: HostTask, origin: Contribution, activity: string) {
  const architect = task.capture.project.architect;
  if (architect?.component !== origin.component) return false;
  const resources = task.capture.components[origin.component]?.activities[activity]?.data.resources;
  return (
    resources?.includes('assessments') &&
    resources.includes('observations') &&
    [
      architect.activity,
      architect.feedbackActivity,
      ...Object.values(architect.selections ?? {}),
    ].includes(origin.activity)
  );
}
