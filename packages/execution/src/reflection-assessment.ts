import { improvementRecord } from '../../architecture/src/improvement.js';
import {
  summarizeAssessment,
  summarizeComponents,
  type JournalEvent,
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
export async function reflectionAssessment(task: HostTask, origin: Contribution, activity: string) {
  const { component } = origin;
  const architect = task.capture.project.architect;
  const reflector = task.capture.components[component]?.activities[activity];
  if (
    architect?.component !== component ||
    architect.activity !== origin.activity ||
    !reflector?.operations?.includes('project-history')
  )
    return;
  const events = task.journal.timeline();
  const recorded = recordedAssessment(events, origin);
  if (!recorded) return;
  const { frame, report, start } = recorded;
  const selection = { component, activity: origin.activity, execution: frame.taskID };
  const { components } = summarizeComponents(events, { ...selection, through: frame.sequence });
  const assessment = summarizeAssessment(
    { execution: frame.taskID, sequence: frame.sequence },
    report,
  );
  return {
    current: { assessment, effort: components[0] ?? null },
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
