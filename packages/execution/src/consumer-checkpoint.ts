import type { Milestone, PlanActivity } from '../../direction/src/index.js';
import type { ActivityOutcome } from '../../workflow/src/index.js';
import { verifyCheckpointChecks, type CheckpointCheckRequest } from './checkpoint-checks.js';
import { git, gitChangedPaths } from './git.js';
import { approvedAssignment } from './guided-work.js';
import type { HostTask } from './index.js';

type Commit = CheckpointCheckRequest['candidate'];

interface CheckpointEvent {
  checkpoint?: { head: string };
  activation?: { milestone: string; outcome: NonNullable<CheckpointEvent['feedback']> };
  feedback?: { kind: string; requester?: string; milestone?: string; owner?: string };
  supplier?: { milestone: string; request: NonNullable<CheckpointEvent['feedback']> };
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
    if (milestone.checkpointFrom) {
      const events = task.observations<CheckpointEvent>();
      await verifyAndRecord(task, pausedCheckpoint(task, milestone, events), events, signal);
    }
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

/**
 * Resolve the producer at the linked request, before any supplier edits.
 * Never run the requester's deliberately failing regression as a passing preflight.
 */
function pausedCheckpoint(
  task: HostTask,
  milestone: Milestone,
  events: CheckpointEvent[],
): CheckpointCheckRequest {
  const { worktree, branch } = task;
  if (!worktree || !branch) throw new Error('Checkpoint verification requires a work branch');
  const { owner, id } = milestone;
  const head = linkedProducer(milestone, events);
  const producer = identity(worktree, head);
  const checks = milestone.steps.flatMap(({ activity, inapplicable }) => {
    if (inapplicable || task.capture.components[owner]?.activities[activity]?.executor) return [];
    const { shell } = task.capture.inspect(owner, activity).grants;
    return shell.verification.flatMap((command) => {
      const service = shell.checkServices?.[command];
      return service ? [{ owner, activity, command, service }] : [];
    });
  });
  if (!checks.length) throw new Error('Supplier has no required Compose verification: ' + id);
  return {
    branch,
    producer,
    candidate: producer,
    retained: identity(worktree, 'HEAD'),
    fixturePaths: [],
    checks,
  };
}

function linkedProducer(milestone: Milestone, events: CheckpointEvent[]) {
  const { id, owner, checkpointFrom } = milestone;
  const link = events.findLastIndex((e) => e.supplier?.milestone === id);
  const request = events[link]?.supplier?.request;
  if (
    request?.kind !== 'supplier' ||
    request.requester !== checkpointFrom ||
    request.owner !== owner ||
    request.milestone !== id
  )
    throw new Error('Missing linked paused requester for ' + id);
  return confirmedRequest(events.slice(0, link), milestone);
}

function confirmedRequest(prior: CheckpointEvent[], { id, owner, checkpointFrom }: Milestone) {
  const feedback = prior.findLastIndex(
    (e) =>
      e.feedback?.kind === 'supplier' &&
      e.feedback.requester === checkpointFrom &&
      e.feedback.milestone === id &&
      e.feedback.owner === owner,
  );
  const prefix = prior.slice(0, feedback);
  const head = prefix.findLast((e) => e.checkpoint)?.checkpoint?.head;
  if (feedback < 0 || !head || prefix.findLast((e) => e.confirmed)?.confirmed !== head)
    throw new Error('Paused requester has no confirmed producer checkpoint: ' + checkpointFrom);
  const activation = prefix.findLast((e) => e.activation)?.activation;
  if (
    activation?.milestone !== checkpointFrom ||
    activation?.outcome.kind !== 'supplier' ||
    activation.outcome.owner !== owner ||
    activation.outcome.milestone !== id
  )
    throw new Error('Missing matching requesting activation for ' + id);
  return head;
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
      boundCheck(producer.owner, producerCheck),
      boundCheck(milestone.owner, boundary.check),
    ],
  };
}

function boundCheck(owner: string, check: Boundary['check']) {
  const { command, activity, service } = check;
  if (!service) throw new Error('Missing approved checkpoint service');
  return { owner, command, activity, service };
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
