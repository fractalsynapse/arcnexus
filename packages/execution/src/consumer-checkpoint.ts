import { isDeepStrictEqual } from 'node:util';
import { resolveOperation } from '../../architecture/src/index.js';
import type { Milestone, PlanActivity } from '../../direction/src/index.js';
import type { ActivityOutcome } from '../../workflow/src/index.js';
import { verifyCheckpointChecks, type CheckpointCheckRequest } from './checkpoint-checks.js';
import { git, gitChangedPaths } from './git.js';
import { approvedAssignment } from './guided-work.js';
import type { HostTask } from './index.js';

type Commit = CheckpointCheckRequest['candidate'];

interface CheckpointEvent {
  confirmed?: string;
  checkpointProducer?: { id: string; owner: string; revision: Commit };
  consumerCheckpoint?: { key: string; run: number; evidence: string };
}

/** Remember the exact confirmed end of the existing supplier assignment. */
export function recordCheckpointProducer(task: HostTask, milestone: Milestone) {
  if (
    !task.worktree ||
    !task.guide?.proposal.assignments?.some(({ consumes }) =>
      consumes?.some(({ from, checkpoint }) => from === milestone.id && checkpoint),
    )
  )
    return;
  const revision = identity(task.worktree, 'HEAD');
  const events = task.observations<CheckpointEvent>();
  if (!events.some(({ confirmed }) => confirmed === revision.commit)) return;
  const previous = events.findLast(
    ({ checkpointProducer }) => checkpointProducer?.id === milestone.id,
  );
  if (previous?.checkpointProducer?.revision.commit !== revision.commit)
    task.note({ checkpointProducer: { id: milestone.id, owner: milestone.owner, revision } });
}

/** Complete the Host-owned gate before granting the activity its normal execution tools. */
export async function verifyConsumerCheckpoint(
  task: HostTask,
  milestone: Milestone,
  activity: PlanActivity,
  signal: AbortSignal,
): Promise<Extract<ActivityOutcome, { kind: 'blocked' }> | undefined> {
  const consumers = approvedAssignment(task, milestone)?.consumes ?? [];
  const before = task.evidence.length;
  try {
    for (const boundary of consumers) {
      if (!boundary.checkpoint || boundary.check.activity !== activity) continue;
      const events = task.observations<CheckpointEvent>();
      const input = checkpointInput(task, milestone, boundary, events);
      await verifyAndRecord(task, input, events, signal);
    }
  } catch (error) {
    signal.throwIfAborted();
    return {
      kind: 'blocked',
      reason: error instanceof Error ? error.message : String(error),
      evidence: task.evidence.slice(before),
    };
  }
}

/** Reuse only an exact successful proof in this writer run. */
async function verifyAndRecord(
  task: HostTask,
  input: CheckpointCheckRequest,
  events: CheckpointEvent[],
  signal: AbortSignal,
) {
  const key = JSON.stringify([input, task.capture.source.revision, task.config.runtime]);
  const run = task.journal.run;
  if (events.some(({ consumerCheckpoint: proof }) => proof?.key === key && proof.run === run))
    return;
  const verified = await verifyCheckpointChecks(task, input, signal);
  task.note({ consumerCheckpoint: { key, run, evidence: verified.evidence } });
}

type Boundary = NonNullable<NonNullable<ReturnType<typeof approvedAssignment>>['consumes']>[number];

/** Reuse the same supplier identity and choose only a confirmed fixture replacement on its lineage. */
function checkpointInput(
  task: HostTask,
  milestone: Milestone,
  boundary: Boundary,
  events: CheckpointEvent[],
): CheckpointCheckRequest {
  const { worktree, branch } = task;
  const producer = recordedProducer(events, boundary.from);
  if (!worktree || !branch) throw new Error('Checkpoint verification requires a work branch');
  const retained = identity(worktree, 'HEAD');
  const { fixturePaths, producerCheck } = boundary.checkpoint!;
  return {
    branch,
    producer: producer.revision,
    candidate: fixtureCheckpoint(
      worktree,
      producer.revision.commit,
      retained.commit,
      fixturePaths,
      events,
    ),
    retained,
    fixturePaths,
    checks: [
      boundCheck(task, producer.owner, producerCheck),
      boundCheck(task, milestone.owner, boundary.check),
    ],
  };
}

/** Require the recorded operation parameters even after the Host adopts a later catalog. */
function boundCheck(task: HostTask, owner: string, check: Boundary['check']) {
  const { operation: id, activity, parameters } = check;
  const actual = resolveOperation(task.capture, id, owner, activity).parameterValues;
  if (
    Object.entries(parameters ?? {}).some(
      ([name, value]) => !isDeepStrictEqual(actual[name], value),
    )
  )
    throw new Error(`Checkpoint check parameters changed: ${owner}/${activity}/${id}`);
  return { owner, id, activity };
}

/** Use the latest confirmed supplier for the same approved assignment identity. */
function recordedProducer(events: CheckpointEvent[], id: string) {
  const producer = events.findLast(
    ({ checkpointProducer }) => checkpointProducer?.id === id,
  )?.checkpointProducer;
  if (!producer) throw new Error('The approved checkpoint supplier has no confirmed work: ' + id);
  return producer;
}

/** Select only worker-confirmed revisions from the current receipt's recorded history. */
function fixtureCheckpoint(
  worktree: string,
  producer: string,
  retained: string,
  fixturePaths: readonly string[],
  events: CheckpointEvent[],
) {
  return selectFixtureCheckpoint(
    worktree,
    producer,
    retained,
    fixturePaths,
    events.flatMap(({ confirmed }) => (confirmed ? [confirmed] : [])),
  );
}

/** Search committed ancestors only and exclude any checkpoint that already contains consumer code. */
export function selectFixtureCheckpoint(
  root: string,
  producer: string,
  head: string,
  fixturePaths: readonly string[],
  confirmed: readonly string[],
): Commit {
  git(root, 'merge-base', '--is-ancestor', producer, head);
  if (!fixturePaths.length) return identity(root, producer);
  const revisions = git(
    root,
    'rev-list',
    '--first-parent',
    '--ancestry-path',
    producer + '..' + head,
  );
  for (const revision of revisions.split('\n').filter(Boolean)) {
    if (!confirmed.includes(revision)) continue;
    const changed = gitChangedPaths(root, producer, revision);
    if (
      fixturePaths.every((path) => changed.includes(path)) &&
      changed.every((path) => fixturePaths.includes(path))
    )
      return identity(root, revision);
  }
  throw new Error('The approved checkpoint fixture has no confirmed replacement');
}

/** Bind the recorded commit to the exact tree that a native check will execute. */
function identity(root: string, ref: string): Commit {
  return {
    commit: git(root, 'rev-parse', ref + '^{commit}'),
    tree: git(root, 'rev-parse', ref + '^{tree}'),
  };
}
