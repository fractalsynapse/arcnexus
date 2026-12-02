import { posix } from 'node:path';
import {
  CollaborationRecords,
  collaborationCommit,
  collaborationText,
  commitWording,
  type RenderedRecord,
} from '../../collaboration/src/index.js';
import type { ActivityCheckpoint, TaskOutcome } from '../../workflow/src/index.js';
import { git, gitChangedPaths } from './git.js';
import { taskWorkTracker, taskCollaborationJournal } from './repository.js';
import type { HostTask } from './index.js';

const pending = 'Pending';
const esc = collaborationText;
type Plan = NonNullable<ReturnType<typeof taskPlan>>;
type Checkpoint = {
  head: string;
  parent: string;
  activity?: ActivityCheckpoint;
  record?: RenderedRecord<'commit'>;
};

/** Read the canonical plan and verification position rather than interpreting provider prose. */
export function taskPlan(task: HostTask) {
  return task.history().findLast((event) => 'plan' in event)?.plan;
}

/** Resolve the task's retained records through the composed Collaboration service. */
export function taskRecords(task: HostTask) {
  const journal = taskCollaborationJournal(task);
  const factory = task.config.collaboration?.records;
  return factory
    ? factory(journal, task.capture.source)
    : new CollaborationRecords(journal, task.capture.source);
}

/** Separate a work title from the full goal and captured engineering plan. */
export function recordTitle(task: HostTask) {
  if (task.guide) return 'Update project architecture';
  const heading = task.goal.match(/^# (.+)$/m)?.[1];
  return (
    esc(heading ?? task.trackingTitle)
      .replace(/\s+(?:on|against|at) (?:revision |commit )?[0-9a-f]{8}\b/gi, '')
      .split('\n')[0]!
      .trim() || 'Update the project'
  );
}

/** Render the accepted baseline or identify the fields still pending at early issue creation. */
export function workRecord(task: HostTask, identity: string) {
  const plan = taskPlan(task);
  return taskRecords(task).render('issue', identity, {
    summary: recordTitle(task),
    instruction: esc(task.goal) || pending,
    scope: plan
      ? list(
          plan.milestones.map(({ owner, intent }) => [owner, intent].filter(Boolean).join(' · ')),
        )
      : pending,
    criteria: plan ? acceptanceRecord(plan) : pending,
    verification: plan
      ? 'Acceptance checks and independent review pending.'
      : 'Awaiting the accepted assignment and its checks.',
  });
}

/** Connect the recorded criteria to their accountable owners. */
export function acceptanceRecord(plan: Plan, passed?: ReadonlySet<string>) {
  return list(
    plan.milestones.flatMap(({ owner, criteria }) =>
      criteria.map(
        ({ id, description }) =>
          `[${passed?.has(id) ? 'x' : ' '}] ${owner} · ${id} · ${description}`,
      ),
    ),
  );
}

/** Render a checkpoint's subject and body from an actual tree and its scoped activity. */
export function checkpointRecord(
  task: HostTask,
  root: string,
  parent: string,
  tree: string,
  activity?: ActivityCheckpoint,
  sync?: string,
) {
  const paths = gitChangedPaths(root, parent, tree);
  const owner = activity?.owner;
  const authored = activity?.outcome.kind === 'completed' ? activity.outcome : undefined;
  const proposed = messageSubject(authored?.commitMessage, paths);
  const selected =
    proposed ??
    (sync ? 'Sync staging with checked changes' : defaultCheckpointSubject(activity, paths));
  const explanation = proposed ? esc(authored!.commitMessage!.body) : esc(authored?.summary ?? '');
  const scope = activity
    ? `${owner}/${activity.step} · ${activity.milestone}`
    : sync
      ? 'Staging sync'
      : 'Partial checked work';
  return taskRecords(task).render('commit', [parent, tree, sync, scope].join(':'), {
    subject: `${commitType(activity, sync)}${owner ? '(' + owner + ')' : ''}: ${selected} (#${task.issue})`,
    summary: checkpointIntent(task, activity),
    changes: `${explanation || (sync ? 'Integrate the observed staging changes.' : 'Preserve the checked changes below.')}\n\n${list(paths)}`,
    scope,
    work: 'Part of #' + task.issue,
  });
}

function checkpointIntent(task: HostTask, activity?: ActivityCheckpoint) {
  const milestone = taskPlan(task)?.milestones.find(({ id }) => id === activity?.milestone);
  return esc(milestone?.intent ?? task.trackingTitle) || recordTitle(task);
}

function commitType(activity: ActivityCheckpoint | undefined, sync: string | undefined) {
  const step = activity?.step;
  if (step === 'testing') return 'test';
  if (step === 'documentation') return 'docs';
  return sync ? 'chore' : 'fix';
}

function defaultCheckpointSubject(activity: ActivityCheckpoint | undefined, paths: string[]) {
  const primary = paths[0] ? posix.basename(paths[0]) : 'checked work';
  if (!activity) return 'Preserve checked edits to ' + primary;
  if (activity.step === 'testing') return 'Update test coverage in ' + primary;
  if (activity.step === 'documentation') return 'Document changes in ' + primary;
  return 'Update ' + primary;
}

/** Treat suggested wording as descriptive only and require referenced project paths to be real. */
export function messageSubject(value: unknown, paths: readonly string[]) {
  const wording = commitWording.safeParse(value);
  if (!wording.success || !paths.length) return;
  const subject = esc(wording.data.subject).split('\n')[0]!.trim();
  return subject && describedFilesMatch(subject + '\n' + wording.data.body, paths)
    ? subject.replace(/^\w+(?:\([\w-]+\))?:\s*/, '')
    : undefined;
}

function describedFilesMatch(text: string, paths: readonly string[]) {
  const named = [...text.matchAll(/(?:^|[\s`])((?:[\w.-]+\/)+[\w.-]+\.[\w]+)(?=[\s`.,)]|$)/g)];
  return named.every(([, path]) => paths.includes(path!));
}

/** Prepare useful records from confirmed checkpoint events before asking a provider to write. */
export async function publishTaskProgress(
  task: HostTask,
  signal: AbortSignal,
  outcome?: TaskOutcome,
) {
  if (!task.issue || signal.aborted) return;
  try {
    await publishProgress(task, task.issue, signal, outcome);
  } catch {
    if (!signal.aborted) task.note({ collaborationPending: { work: task.issue } });
  }
}

async function publishProgress(
  task: HostTask,
  issue: string,
  signal: AbortSignal,
  outcome?: TaskOutcome,
) {
  const records = taskRecords(task);
  recordCheckpointUpdates(task, records);
  recordRoutingUpdate(task, records, outcome);
  recordAcceptedScope(task, records);
  const pending = records.pendingComments();
  if (!pending.length) return;
  const tracker = taskWorkTracker(task, signal);
  for (const record of pending) {
    try {
      if (!tracker.comment) throw new Error('The work tracker cannot publish progress');
      await tracker.comment(issue, record);
      records.written(record);
    } catch {
      if (signal.aborted) return;
      task.note({ collaborationPending: { key: record.key, work: issue } });
    }
  }
}

function recordCheckpointUpdates(task: HostTask, records: CollaborationRecords) {
  const events = task.observations<{ confirmed?: string; checkpoint?: Checkpoint }>();
  const confirmed = new Set(events.map((event) => event.confirmed));
  for (const { checkpoint } of events)
    if (checkpoint?.record && confirmed.has(checkpoint.head))
      recordProgress(task, records, checkpoint);
}

function recordProgress(task: HostTask, records: CollaborationRecords, checkpoint: Checkpoint) {
  const record = checkpoint.record!;
  const { activity, head } = checkpoint;
  records.render('comment', 'checkpoint:' + head, {
    subject: activity ? `${activity.owner} · ${activity.step}` : 'Checked work saved',
    summary: record.fields.summary!,
    changes: `${collaborationCommit(task.capture.source.remote, head)}\n\n${record.fields.changes!}`,
    verification: activityVerification(task, activity),
    next:
      activity?.outcome.kind === 'completed'
        ? 'Continue the accepted activity sequence.'
        : 'Resume the responsible activity from this checkpoint.',
  });
}

function activityVerification(task: HostTask, activity?: ActivityCheckpoint) {
  if (activity?.outcome.kind !== 'completed')
    return 'Partial checkpoint. Activity verification remains pending.';
  const receipts = new Set(activity.outcome.evidence);
  const observed = task.observations<{
    check?: { id: string; log: string; status?: number | string | null };
    scope?: { expected?: string };
  }>();
  return list(
    observed.flatMap(({ check, scope }) =>
      check && receipts.has(check.log)
        ? [
            check.id +
              ' · ' +
              (typeof check.status === 'number'
                ? 'Exit ' + check.status + ' · expected ' + (scope?.expected ?? 'pass')
                : (check.status ?? 'Unavailable')),
          ]
        : [],
    ),
    'Activity completed. Candidate and staging checks follow.',
  );
}

function recordAcceptedScope(task: HostTask, records: CollaborationRecords) {
  const issue = records.retained('issue')[0];
  const plan = taskPlan(task);
  if (!plan || !issue || issue.fields.scope !== pending) return;
  records.render('comment', 'route:assignment:' + JSON.stringify(plan), {
    subject: 'Assignment accepted',
    summary: recordTitle(task),
    changes: list(
      plan.milestones.map(({ owner, intent }) => [owner, intent].filter(Boolean).join(' · ')),
    ),
    verification: acceptanceRecord(plan),
    next: 'Continue with the accepted assignment.',
  });
}

function recordRoutingUpdate(task: HostTask, records: CollaborationRecords, outcome?: TaskOutcome) {
  for (const event of task.history()) {
    if ('repair' in event && event.repair) {
      const { repair } = event;
      routingComment(records, 'repair', repair, repair.reason, repair.activity);
    }
    if (
      'feedback' in event &&
      ['supplier', 'escalation', 'rejection'].includes(event.feedback.kind)
    )
      routingComment(
        records,
        event.feedback.kind,
        event.feedback,
        feedbackReason(event.feedback),
        'Direction',
      );
  }
  const detail = outcome && 'reason' in outcome ? outcome.reason : undefined;
  if (detail)
    routingComment(
      records,
      'hold',
      [task.journal.run, outcome?.kind, detail],
      detail,
      'Resume the retained workflow.',
    );
}

function feedbackReason(feedback: object) {
  if ('reason' in feedback && typeof feedback.reason === 'string') return feedback.reason;
  if ('question' in feedback && typeof feedback.question === 'string') return feedback.question;
  return 'Direction is updating the accepted assignment from the recorded findings.';
}

function routingComment(
  records: CollaborationRecords,
  name: string,
  key: unknown,
  summary: string,
  next: string,
) {
  records.render('comment', 'route:' + JSON.stringify([name, key]), {
    subject: 'Workflow ' + name,
    summary: esc(summary) || pending,
    changes: 'See confirmed checkpoint updates on this work item.',
    verification: 'See the trusted check observations retained in the run.',
    next,
  });
}

/** Read committed descriptions for the reviewed candidate using exact Git identities. */
export const documentedPaths = gitChangedPaths;

export function documentedCommits(task: HostTask, base: string, head: string, links = true) {
  const root = task.worktree ?? task.capture.source.root;
  const lines = git(root, 'log', '--reverse', '--format=%H%x09%s', base + '..' + head, '--')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [commit, subject] = line.split('\t', 2);
      return links
        ? collaborationCommit(task.capture.source.remote, commit!) + ' · ' + esc(subject!)
        : subject!;
    });
  return lines.map((line) => '- ' + line).join('\n') || 'None recorded.';
}

/** Build a compact trusted continuation alongside the original agent assignment. */
export function collaborationResumeContext(task: HostTask) {
  const events = task.history();
  const retained = task.observations<ContinuationObservation>();
  const checkpoint = retained.findLast(({ confirmed }) => confirmed)?.confirmed;
  const records = taskRecords(task);
  const progress = records.retained('comment').at(-1)?.fields;
  if (!checkpoint && !progress) return;
  const position = events.findLast((event) => 'position' in event)?.position;
  const plan = taskPlan(task);
  return {
    baseline: task.goal,
    acceptance: records.retained('issue')[0]?.fields.criteria,
    checkpoint,
    next: position && plan?.milestones[position.completed],
    position,
    decisions: events.filter((event) => 'feedback' in event || 'repair' in event),
    evidence: continuationEvidence(retained),
    progress,
  };
}

type ContinuationObservation = {
  confirmed?: string;
  check?: { id: string; status?: number | string | null; log: string };
  clarification?: { scope?: string; question: string; answer?: string };
  scope?: { owner?: string; activity?: string; expected?: string };
};

/** Supply exact internal evidence references and the latest state of each question. */
function continuationEvidence(events: readonly ContinuationObservation[]) {
  const checks = new Map<string, unknown>();
  const questions = new Map<string, NonNullable<ContinuationObservation['clarification']>>();
  for (const { check, scope, clarification } of events) {
    if (check) checks.set(JSON.stringify([check.id, scope]), { ...check, scope });
    if (clarification?.question)
      questions.set(JSON.stringify([clarification.scope, clarification.question]), clarification);
  }
  return {
    checks: [...checks.values()],
    openQuestions: [...questions.values()].filter((entry) => entry.answer === undefined),
  };
}

export function list(values: readonly string[], empty = 'None recorded.') {
  return values.length ? values.map((value) => '- ' + esc(value)).join('\n') : empty;
}
