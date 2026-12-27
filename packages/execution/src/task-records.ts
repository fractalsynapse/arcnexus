import { basename } from 'node:path';
import {
  CollaborationRecords,
  collaborationCheckResult,
  collaborationCommit,
  collaborationSubject,
  collaborationText,
  type RenderedRecord,
} from '../../collaboration/src/index.js';
import type { Feedback } from '../../direction/src/index.js';
import type { ActivityCheckpoint, ActivityRepair, TaskOutcome } from '../../workflow/src/index.js';
import { registeredContextEvidence } from './context-evidence.js';
import { completedChange } from './record-changes.js';
import { taskWorkTracker, taskCollaborationJournal } from './repository.js';
import type { HostTask } from './index.js';
import { workBriefText } from './work-brief.js';
export { recordWorkBrief, type WorkBrief } from './work-brief.js';

export {
  changeList,
  changeOwner,
  changeCommitType,
  commitSubject,
  fileChange,
  documentedChanges,
  documentedCommits,
  messageSubject,
} from './record-changes.js';

import { approvedGuide } from './architecture-edits.js';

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
    task.goal.match(/^# (.+)$/m)?.[1] ??
    task.goal;
  return (
    collaborationSubject(heading)
      ?.replace(/\s+(?:on|against|at) (?:revision |commit )?[0-9a-f]{8}\b/gi, '')
      .trim() || 'Update the project'
  );
}

function objectives(task: HostTask, plan?: Plan) {
  return (
    plan?.focus.objectives
      .map((text) => publicEvidence(task, text))
      .filter(Boolean)
      .join('\n\n') ?? ''
  );
}

/** Render the accepted baseline or identify the fields still pending at early issue creation. */
export function workRecord(task: HostTask, identity: string) {
  const plan = taskPlan(task);
  const subject = recordTitle(task);
  return taskRecords(task).render('issue', identity, {
    subject,
    summary: [objectives(task, plan) || subject, workBriefText(task)].filter(Boolean).join('\n\n'),
    instruction: publicEvidence(task, task.goal) || pending,
    scope: workScope(task, plan),
    criteria: plan ? acceptanceRecord(task, plan) : 'Acceptance criteria are pending Direction.',
    verification: workNext(task, plan),
  });
}

function workScope(task: HostTask, plan: Plan | undefined, guide = task.guide?.proposal) {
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
  return [
    !plan ? planPending : 'Start with ' + nextActivity(plan) + '.',
    !plan &&
      task.guide &&
      'Checkpoint the approved architecture before starting its prerequisite assignments.',
    'Captured staging ' + collaborationCommit(remote, revision) + '.',
    plannedChecks(task),
    'Independent review is pending.',
  ]
    .filter(Boolean)
    .join(' ');
}

function plannedChecks(task: HostTask) {
  const checks = task.capture.inspectChecks('acceptance').shell.verification;
  return checks.length
    ? 'Planned candidate checks · ' + checks.map((check) => esc(check)).join(', ') + '.'
    : '';
}

/** Provide a stable, findable run and artifact name for authorized evidence. */
export function publicEvidence(task: HostTask, text: string) {
  return collaborationText(text, (path) => retainedArtifact(task, path));
}

function retainedArtifact(task: HostTask, path: string) {
  const artifact = /^(\d+)-\d+-(.+)$/.exec(basename(path));
  if (!artifact || !task.journal.artifactRecorded(path)) return undefined;
  return 'ArcNexus run #' + artifact[1] + ' · ' + artifact[2];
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
  issue = task.issue,
) {
  if (signal.aborted) return false;
  if (!issue) return true;
  try {
    return await publishProgress(task, issue, signal, outcome);
  } catch {
    if (!signal.aborted) task.note({ collaborationPending: { work: issue } });
    return false;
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
  recordAcceptedScope(task, records);
  recordRoutingUpdate(task, records);
  recordHold(task, records, outcome);
  const pending = records.pendingComments();
  if (!pending.length) return true;
  const tracker = taskWorkTracker(task, signal);
  for (const record of pending) {
    try {
      if (!tracker.comment) throw new Error('The work tracker cannot publish progress');
      await tracker.comment(issue, record);
      records.written(record);
    } catch {
      if (signal.aborted) return false;
      task.note({ collaborationPending: { key: record.key, work: issue } });
    }
  }
  return records.pendingComments().length === 0;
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
    subject: completedChange(record!.fields.subject!),
    summary: '',
    changes: 'See checkpoint ' + collaborationCommit(task.capture.source.remote, head) + '.',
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
        ? [collaborationCheckResult(check.status, scope?.expected) + ' · ' + esc(check.id)]
        : [],
    )
    .join(' · ');
}

function recordAcceptedScope(task: HostTask, records: CollaborationRecords) {
  const issue = records.retained('issue')[0];
  const plan = taskPlan(task);
  if (!plan || !issue) return;
  const scope = workScope(task, plan, approvedGuide(task, 'verified-history')?.proposal);
  const criteria = acceptanceRecord(task, plan);
  if (issue.fields.scope === scope && issue.fields.criteria === criteria) return;
  const intake = issue.fields.verification?.includes(planPending);
  const summary = intake ? objectives(task, plan) : '';
  records.render(
    'comment',
    'route:assignment-context:' + JSON.stringify([scope, criteria, summary]),
    {
      subject: intake ? 'Assignment accepted.' : 'Accepted assignment updated.',
      summary,
      changes: '\n\n**Scope and ownership**\n\n' + scope,
      verification: '\n\n**Acceptance criteria**\n\n' + criteria,
      next:
        '\n\n' +
        ['Planned next activity · ' + nextActivity(plan) + '.', plannedChecks(task)]
          .filter(Boolean)
          .join(' '),
    },
  );
}

function recordRoutingUpdate(task: HostTask, records: CollaborationRecords) {
  let plan: Plan | undefined;
  for (const event of task.history()) {
    if ('plan' in event) plan = event.plan;
    if ('feedback' in event) recordHandoff(task, records, event.feedback);
    if ('repair' in event && event.repair) recordRepair(task, records, event.repair, plan);
  }
}

function recordRepair(
  task: HostTask,
  records: CollaborationRecords,
  repair: ActivityRepair,
  plan?: Plan,
) {
  const owner = plan?.milestones.find(({ id }) => id === repair.milestone)?.owner;
  const evidence = repair.evidence.flatMap((path) => retainedArtifact(task, path) ?? []);
  routingComment(task, records, {
    key: ['repair', repair],
    subject: 'Activity returned for repair.',
    detail: holdSituation(task, repair.reason, repair.evidence),
    next: 'Next · ' + esc([owner, repair.activity].filter(Boolean).join(' · ')) + '.',
    evidence: evidence.length ? 'Evidence · ' + evidence.join(', ') + '.' : '',
  });
}

function recordHandoff(task: HostTask, records: CollaborationRecords, feedback: Feedback) {
  if (feedback.kind === 'supplier') {
    routingComment(task, records, {
      key: ['supplier', feedback],
      subject: 'Dependency requested.',
      detail: feedback.reason,
      next: feedback.owner + ' owns the requested work.',
    });
  } else if (feedback.kind === 'escalation') {
    routingComment(task, records, {
      key: ['escalation', feedback],
      subject: 'Decision needed.',
      detail: feedback.question,
      next: 'Direction will resolve the question from the recorded context.',
    });
  } else if (feedback.kind === 'rejection') {
    routingComment(task, records, {
      key: ['rejection', feedback],
      subject: 'Independent review requested changes.',
      detail: feedback.findings
        .map(({ owner, reason }) => owner + ' · ' + shortSituation(task, reason))
        .join(' '),
      next: 'Direction will route the findings to the accountable stewards.',
    });
  }
}

function recordHold(task: HostTask, records: CollaborationRecords, outcome?: TaskOutcome) {
  if (!outcome || !('reason' in outcome) || !outcome.reason) return;
  const detail = holdSituation(task, outcome.reason, outcome.evidence);
  const resume = resumeNote(task);
  if (
    records
      .retained('comment')
      .some(
        ({ event, fields }) =>
          event.startsWith('route:["Hold",') && fields.summary === detail && fields.next === resume,
      )
  )
    return;
  routingComment(task, records, {
    key: ['Hold', [outcome.kind, outcome.reason, resume]],
    subject: 'Work paused.',
    detail,
    next: resume,
  });
}

/** Refer to retained evidence when an underlying command supplied a raw diagnostic. */
function holdSituation(task: HostTask, reason: string, evidence: readonly string[]) {
  if (!/^Command failed\b/i.test(reason.trimStart())) return shortSituation(task, reason);
  const artifact = evidence
    .filter((path) => reason.includes(path))
    .map((path) => retainedArtifact(task, path))
    .find(Boolean);
  return (
    'A required operation failed. See ' +
    (artifact ?? 'ArcNexus run #' + task.journal.run) +
    ' for the diagnostic.'
  );
}

type RoutingUpdate = {
  key: unknown;
  subject: string;
  detail: string;
  next: string;
  evidence?: string;
};

function routingComment(
  task: HostTask,
  records: CollaborationRecords,
  { key, subject, detail, next, evidence = '' }: RoutingUpdate,
) {
  records.render('comment', 'route:' + JSON.stringify(key), {
    subject,
    summary: shortSituation(task, detail),
    changes: '',
    verification: evidence,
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
  const decisions = events.filter((event) => 'feedback' in event || 'repair' in event);
  return {
    baseline: task.goal,
    acceptance: records.retained('issue')[0]?.fields.criteria,
    checkpoint,
    next: position && plan?.milestones[position.completed],
    position,
    decisionEvidence: decisions.length
      ? registeredContextEvidence(task, 'collaboration-decisions', decisions)
      : undefined,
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
