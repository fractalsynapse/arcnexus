import { basename } from 'node:path';
import {
  CollaborationRecords,
  collaborationCommit,
  collaborationText,
  type RenderedRecord,
} from '../../collaboration/src/index.js';
import type { ActivityCheckpoint, TaskOutcome } from '../../workflow/src/index.js';
import { taskWorkTracker, taskCollaborationJournal } from './repository.js';
import type { HostTask } from './index.js';

export {
  changeList,
  fileChange,
  documentedChanges,
  documentedCommits,
  messageSubject,
} from './record-changes.js';

const pending = 'Pending';
const esc = collaborationText;
const planPending = 'Direction is preparing the accepted plan.';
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
  const heading =
    task.guide?.proposal.purpose ??
    taskPlan(task)?.focus.purpose ??
    task.goal.match(/^# (.+)$/m)?.[1];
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
  const subject = recordTitle(task);
  return taskRecords(task).render('issue', identity, {
    subject,
    summary: list(plan?.focus.objectives ?? [], subject),
    instruction: publicEvidence(task, task.goal) || pending,
    scope: workScope(task, plan),
    criteria: plan ? acceptanceRecord(task, plan) : 'Acceptance criteria are pending Direction.',
    verification: workNext(task, plan),
  });
}

function workScope(task: HostTask, plan?: Plan) {
  const guide = task.guide?.proposal;
  const scope = [
    plan &&
      list(
        plan.milestones.map(({ owner, intent, dependsOn }) =>
          [owner, intent, dependsOn?.length && 'after ' + dependsOn.join(', ')]
            .filter(Boolean)
            .join(' · '),
        ),
      ),
    plan?.focus.constraints.length && '**Constraints**\n\n' + list(plan.focus.constraints),
    guide?.files.length &&
      '**Approved architecture files**\n\n' + list(guide.files.map(({ path }) => path)),
    guide?.consequences.length && '**Consequences**\n\n' + list(guide.consequences),
    guide?.assignments?.length &&
      '**Prerequisite assignments**\n\n' +
        list(
          guide.assignments.map(({ owner, purpose, dependsOn }) =>
            [owner, purpose, dependsOn.length && 'after ' + dependsOn.join(', ')]
              .filter(Boolean)
              .join(' · '),
          ),
        ),
  ];
  return scope.filter(Boolean).join('\n\n') || 'Scope is pending Direction.';
}

function workNext(task: HostTask, plan?: Plan) {
  const { remote, revision } = task.capture.source;
  const checks = task.capture.project.checks?.acceptance ?? [];
  return [
    'Captured staging ' + collaborationCommit(remote, revision) + '.',
    !plan ? planPending : 'Start with ' + nextActivity(plan) + '.',
    !plan &&
      task.guide &&
      'Checkpoint the approved architecture before starting its prerequisite assignments.',
    checks.length &&
      'Candidate checks include ' + checks.map((check) => esc(check)).join(', ') + '.',
    'Independent review is pending.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Provide a stable, findable run and artifact name for authorized evidence. */
export function publicEvidence(task: HostTask, text: string) {
  return collaborationText(text, (path) => {
    const artifact = /^(\d+)-\d+-(.+)$/.exec(basename(path));
    if (!artifact || !task.journal.artifactRecorded(path)) return undefined;
    return 'ArcNexus run #' + artifact[1] + ' · ' + artifact[2];
  });
}

function nextActivity(
  plan: Plan,
  position?: { completed: number; activities: Readonly<Record<string, number>> },
) {
  const milestone = plan.milestones[position?.completed ?? 0];
  if (!milestone) return 'independent review or staging verification';
  const step = milestone.steps
    .slice(position?.activities[milestone.id] ?? 0)
    .find(({ inapplicable }) => !inapplicable);
  return esc([milestone.owner, step?.activity, milestone.intent].filter(Boolean).join(' · '));
}

/** Connect the recorded criteria to their accountable owners. */
export function acceptanceRecord(task: HostTask, plan: Plan, passed?: ReadonlySet<string>) {
  return bullets(
    plan.milestones.flatMap(({ owner, criteria }) =>
      criteria.map(
        ({ id, description }) =>
          `[${passed?.has(id) ? 'x' : ' '}] ${owner} · ${id} · ${publicEvidence(task, description)}`,
      ),
    ),
  );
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
  recordRoutingUpdate(task, records);
  recordHold(task, records, outcome);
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

function recordProgress(
  task: HostTask,
  records: CollaborationRecords,
  { head, activity, record }: Checkpoint,
) {
  records.render('comment', 'checkpoint:' + head, {
    subject:
      record!.fields.subject!.replace(/^\w+(?:\([\w-]+\))?: /, '').replace(/ \(#\d+\)$/, '') + '.',
    summary: '',
    changes: 'Checkpoint ' + collaborationCommit(task.capture.source.remote, head) + '.',
    verification: activityVerification(task, activity),
    next: '',
  });
}

function activityVerification(task: HostTask, activity?: ActivityCheckpoint) {
  if (activity?.outcome.kind !== 'completed') return '';
  const receipts = new Set(activity.outcome.evidence);
  const observed = task.observations<{
    check?: { id: string; log: string; status?: number | string | null };
    scope?: { expected?: string };
  }>();
  return observed
    .flatMap(({ check, scope }) =>
      check && receipts.has(check.log)
        ? [
            check.id +
              ' · ' +
              (typeof check.status === 'number'
                ? 'Exit ' + check.status + ' · expected ' + (scope?.expected ?? 'pass')
                : (check.status ?? 'Unavailable')),
          ]
        : [],
    )
    .join('; ');
}

function recordAcceptedScope(task: HostTask, records: CollaborationRecords) {
  const issue = records.retained('issue')[0];
  const plan = taskPlan(task);
  if (!plan || !issue?.fields.verification?.includes(planPending)) return;
  records.render('comment', 'route:assignment:' + JSON.stringify(plan), {
    subject: 'Assignment accepted.',
    summary: recordTitle(task) + '.',
    changes: '',
    verification: '',
    next: 'Start with ' + nextActivity(plan) + '.',
  });
}

function recordRoutingUpdate(task: HostTask, records: CollaborationRecords) {
  for (const event of task.history()) {
    if ('repair' in event && event.repair) {
      const { repair } = event;
      routingComment(
        task,
        records,
        'Repair',
        repair,
        repair.reason,
        'Return to ' + repair.activity + '.',
      );
    }
    if (
      'feedback' in event &&
      ['supplier', 'escalation', 'rejection'].includes(event.feedback.kind)
    )
      routingComment(
        task,
        records,
        event.feedback.kind,
        event.feedback,
        feedbackReason(event.feedback),
        'Direction will resolve the handoff.',
      );
  }
}

function recordHold(task: HostTask, records: CollaborationRecords, outcome?: TaskOutcome) {
  const detail = outcome && 'reason' in outcome ? outcome.reason : undefined;
  if (detail)
    routingComment(
      task,
      records,
      'Hold',
      [task.journal.run, outcome?.kind, detail],
      detail,
      resumeNote(task),
    );
}

function feedbackReason(feedback: object) {
  if ('reason' in feedback && typeof feedback.reason === 'string') return feedback.reason;
  if ('question' in feedback && typeof feedback.question === 'string') return feedback.question;
  return 'Direction is updating the accepted assignment from the recorded findings.';
}

function routingComment(
  task: HostTask,
  records: CollaborationRecords,
  name: string,
  key: unknown,
  summary: string,
  next: string,
) {
  records.render('comment', 'route:' + JSON.stringify([name, key]), {
    subject: name[0]!.toUpperCase() + name.slice(1) + '.',
    summary: shortSituation(task, summary),
    changes: '',
    verification: '',
    next,
  });
}

function shortSituation(task: HostTask, summary: string) {
  const line = publicEvidence(task, summary).split('\n').find(Boolean) ?? '';
  return line && !/[.!?]$/.test(line) ? line + '.' : line;
}

function resumeNote(task: HostTask) {
  const history = task.history();
  const position = history.findLast((event) => 'position' in event)?.position;
  const checkpoint = task
    .observations<{ confirmed?: string }>()
    .findLast(({ confirmed }) => confirmed)?.confirmed;
  const plan = taskPlan(task);
  return [
    checkpoint &&
      'Resume from ' + collaborationCommit(task.capture.source.remote, checkpoint) + '.',
    plan && 'Current step · ' + nextActivity(plan, position) + '.',
  ]
    .filter(Boolean)
    .join(' ');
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
  return bullets(
    values.map((value) => esc(value)),
    empty,
  );
}

function bullets(values: readonly string[], empty = 'None recorded.') {
  return values.length ? values.map((value) => '- ' + value).join('\n') : empty;
}
