import { producerRegression } from './producer-red.js';
import { isDeepStrictEqual } from 'node:util';
import { probeTestStack } from './test-stack.js';
import { z } from 'zod';
import { digest } from './edits.js';
import { lstatSync } from 'node:fs';
import { logDigest } from './command-checks.js';
import { checkpointGrants } from './project-tools.js';
import type { Milestone, PlanActivity } from '../../direction/src/index.js';
import type { ActivityOutcome } from '../../workflow/src/index.js';
import {
  validateCheckpoint,
  verifyCheckpointChecks,
  type CheckpointCheckRequest,
} from './checkpoint-checks.js';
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
  consumerCheckpoint?: Proof;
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
      const input = pausedCheckpoint(task, milestone, events);
      await verifyAndRecord(task, milestone.id, input, events, signal, milestone);
    }
    for (const boundary of consumers) {
      if (!boundary.checkpoint || boundary.check.activity !== activity) continue;
      const events = task.observations<CheckpointEvent>();
      const input = checkpointInput(task, milestone, boundary, events);
      await verifyAndRecord(task, milestone.id, input, events, signal);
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
    const { shell } = task.capture.inspectVerification(owner, activity).grants;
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

interface Proof {
  producerRed?: ReturnType<typeof producerRegression>;
  services?: string;
  key: string;
  run: number;
  evidence: string;
  digest: string;
  retained: string;
  logs: { log: string; digest: string }[];
}

/** Bind detached checks to their inputs and the admitted provider, independently of later supplier edits. */
function detachedKey(
  task: HostTask,
  milestone: string,
  { retained: _head, ...input }: CheckpointCheckRequest,
) {
  const { testStackSocket: socket, runtime } = task.config;
  if (!socket || !runtime) throw new Error('Missing admitted checkpoint provider');
  const { dev, ino, ctimeNs } = lstatSync(socket, { bigint: true });
  return JSON.stringify([
    milestone,
    input,
    task.capture.source.revision,
    runtime,
    socket,
    String(dev),
    String(ino),
    String(ctimeNs),
  ]);
}

const service = z.object({
  ID: z.string().min(1),
  Service: z.string().min(1),
  State: z.string().min(1),
  Health: z.string().optional(),
});

/** Ignore display uptime, but require live container identities, health and exact image and source bindings. */
async function services(
  task: HostTask,
  signal: AbortSignal,
  checks?: Awaited<ReturnType<typeof verifyCheckpointChecks>>['checks'],
) {
  const { output, images, source } = await probeTestStack(task.config.testStackSocket, signal);
  if (!source || !images || !Object.keys(images).length) return;
  try {
    const rows: unknown[] = output
      .trim()
      .split('\n')
      .flatMap((line) => JSON.parse(line));
    const state = service.array().nonempty().parse(rows);
    if (
      checks?.some(
        ({ scope, result }) =>
          result.stack?.source !== source ||
          !isDeepStrictEqual(result.stack.images, images) ||
          !state.some((row) => row.Service === scope.service && row.State === 'running'),
      )
    )
      return;
    state.sort((a, b) => a.ID.localeCompare(b.ID));
    return digest(JSON.stringify([source, images, state]));
  } catch {
    // Unknown status output cannot justify reuse.
    return;
  }
}

/** Revalidate the live branch while preserving the original native report and log identities. */
async function verifyAndRecord(
  task: HostTask,
  milestone: string,
  input: CheckpointCheckRequest,
  events: CheckpointEvent[],
  signal: AbortSignal,
  linked?: Milestone,
) {
  const key = detachedKey(task, milestone, input);
  const run = task.journal.run;
  const prior = events.findLast(
    ({ consumerCheckpoint: p }) => p?.key === key && p.run === run,
  )?.consumerCheckpoint;
  if (prior?.services && prior.services === (await services(task, signal)))
    return reuseProof(task, input, prior, signal);
  const { evidence, checks } = await verifyCheckpointChecks(task, input, signal);
  const logs = checks.map(({ result: { log, digest } }) => ({ log, digest }));
  const source = checks[0]!.result.inputs.source;
  const proof: Proof = {
    producerRed: linked ? producerRegression(task, linked, source) : undefined,
    key,
    run,
    evidence,
    digest: logDigest(evidence),
    services: await services(task, signal, checks),
    logs,
    retained: input.retained.commit,
  };
  task.note({ consumerCheckpoint: proof });
}

/** Recheck the current ref and retained artifacts before granting a subsequent activity. */
async function reuseProof(
  task: HostTask,
  input: CheckpointCheckRequest,
  prior: Proof,
  signal: AbortSignal,
) {
  await validateCheckpoint(task, input, signal);
  git(
    task.capture.source.root,
    'merge-base',
    '--is-ancestor',
    prior.retained,
    input.retained.commit,
  );
  for (const scope of input.checks) checkpointGrants(task.capture, scope);
  task.restoreArtifact(prior.evidence, prior.digest);
  for (const { log, digest } of prior.logs) task.restoreArtifact(log, digest);
  task.note({
    consumerCheckpointReuse: { evidence: prior.evidence, retained: input.retained, run: prior.run },
  });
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

/** Resolve only the current provider and confirmed checkpoint, including after a restart. */
export function sharedProducerEvidence(task: HostTask, milestone: Milestone) {
  if (!milestone.checkpointFrom) return;
  const events = task.observations<CheckpointEvent>();
  const input = pausedCheckpoint(task, milestone, events);
  const key = detachedKey(task, milestone.id, input);
  const proof = events.findLast(
    (e) => e.consumerCheckpoint?.key === key && e.consumerCheckpoint.run === task.journal.run,
  )?.consumerCheckpoint;
  const red = proof?.producerRed;
  if (!red) return;
  task.restoreArtifact(red.log, red.digest);
  if (logDigest(red.log) !== red.digest) throw new Error('Changed producer evidence');
  return { ...red, checkpoint: input.producer };
}
