import type { Context } from 'cordis';
import { activities, type Plan, type Rejection } from '../../direction/src/index.js';
import {
  Clarifications,
  editFingerprint,
  fileChange,
  hostTask,
  requireActivityVerification,
  reconcileCheckpoint,
  recordWorkBrief,
  saveCheckpoint,
  type CheckedEdit,
  verifiedGoalRun,
} from '../../execution/src/index.js';
import type { TaskInput, TaskObserver, TaskSession } from '../../workflow/src/index.js';
import { splitMarkdown } from '../../foundation/src/markdown-document.js';
import { readGoal } from './inventory.js';
import { guideDirectory, guideIndex, guideRecord, withGuideID } from './guide-index.js';
import type { GuideDraft } from './guide-draft.js';
import { guideDraftBrief, guideDraftOutcome } from './draft-outcome.js';
import { ObjectiveRecommendations } from './objective-recommendation.js';
import { generatePlannerResponse, validatePlannerResponse } from './model-response.js';
import { plannerOutputSchema } from './output-schema.js';
import { objectiveChangeMessages, type ObjectiveDraft } from './objective-review.js';
import { plannerActivity as selection, plannerAssignment, plannerSelection } from './assignment.js';
import { decodeProposal, type Proposal } from './proposal.js';
import {
  objectivePath,
  objectiveRecord,
  planningBrief,
  reportProposal,
  showPatch,
  textDigest,
  type GoalPatch,
  type HumanReply,
} from './records.js';

export { plannerDataPlugin, type ResolvePlanCapture } from './data.js';

declare module 'cordis' {
  interface Context {
    planner: Planner;
  }
}

type HostTask = ReturnType<typeof hostTask>;
const aligningGoals = {
  phase: 'planning',
  message: 'Planner is aligning goals with the approved objectives.',
} as const;
type Mode = NonNullable<TaskInput['planning']>;
interface PendingProposal {
  proposal: Proposal;
  report: string;
  feedback?: string;
}
interface RetainedEdits {
  edits: CheckedEdit[];
  report: string;
}

interface Alignment {
  mode: Mode;
  approved: ObjectiveDraft[];
  discovery?: string;
  findings?: readonly Rejection[];
  progress: TaskObserver['progress'];
  signal: AbortSignal;
}

/** Map captured goals and prepare exact records for reviewed delivery. */
export class Planner {
  /** Use the application's Agent service for every Planner proposal and refinement. */
  constructor(private readonly agent: Context['agent']) {}

  /** Retain the exact operator draft and bind the checked edit to its captured revision. */
  async proposeDraft(
    session: TaskSession,
    draft: GuideDraft,
    progress: TaskObserver['progress'],
    signal: AbortSignal,
  ) {
    const task = hostTask(session);
    if (task.capture.source.revision !== draft.revision)
      throw new Error('The selected guide revision is stale');
    const kind = draft.kind ?? 'goals';
    const existing = guideIndex(task.capture, kind).get(draft.id);
    if (!existing) throw new Error('The selected guide is unavailable');
    const { path, content: before } = existing;
    validateDraft(task, path, draft);
    if (before === draft.content) return planned(task, 'The guide is unchanged.', []);
    signal.throwIfAborted();
    const edit = { path, before, content: draft.content };
    const edits = [edit];
    const patch = showPatch(edits);
    const report = task.store('guide-draft.diff', patch);
    if (kind === 'objectives') recordObjectiveDraft(task, draft, edit, report);
    recordWorkBrief(task, guideDraftBrief(kind, path, before));
    progress({ phase: 'planning', message: 'Guide draft prepared for review', evidence: [report] });
    return retainEdits(task, edits, report, guideDraftOutcome(kind, draft.content, patch));
  }

  /** Report a mapping, or use the shared task lane to deliver its approved records. */
  async propose(
    session: TaskSession,
    mode: Mode,
    progress: TaskObserver['progress'],
    signal: AbortSignal,
    findings?: readonly Rejection[],
  ) {
    const task = hostTask(session);
    if (mode === 'objective' && session.capture.source.paths.includes(objectivePath(session)))
      return planned(task, 'The exact objective is already recorded.', [objectivePath(session)]);
    const recommendations =
      mode === 'recommendation'
        ? await new ObjectiveRecommendations(task, this.agent, signal).review()
        : undefined;
    if (recommendations)
      recordRecommendations(task, recommendations.batch, recommendations.selected, progress);
    if (recommendations?.declined)
      return planned(task, 'Objective recommendations were declined.', []);
    if (recommendations?.selected.length) progress(aligningGoals);
    if (!task.branch) task.planningWorkspace(signal);
    return this.align(task, {
      mode,
      approved: recommendations?.selected ?? [],
      discovery: task.config.focusedRecommendation ? recommendations?.batch.summary : undefined,
      findings,
      progress,
      signal,
    });
  }

  /** Feed exact human intent into normal goal alignment and checked delivery. */
  private async align(task: HostTask, input: Alignment) {
    const { mode, findings, progress, signal } = input;
    const previous = findings ? appliedEdits(task) : undefined;
    const data = assignment(task, input);
    const { proposal, report } = await this.proposal(task, data, signal, previous);
    progress({
      phase: 'planning',
      message: 'Planner assessed the project’s goals',
      evidence: [report],
    });
    const edits = goalPatches(task, proposal, previous);
    if (
      mode === 'objective' &&
      !(await includeObjective(task, { proposal, edits, previous, data, signal, progress }))
    )
      return planned(task, 'The objective change was declined.', [report]);
    edits.push(
      ...input.approved.flatMap(({ path, before, content }) =>
        previous?.get(path) === content ? [] : [{ path, before, content }],
      ),
    );
    if (edits.length) recordWorkBrief(task, planningBrief(proposal, input.approved));
    return retainEdits(task, edits, report, proposal.summary);
  }

  /** Apply exactly the journaled edits, skipping files already recovered from checkpoints. */
  async apply(session: TaskSession, signal: AbortSignal) {
    const task = hostTask(session);
    const result = task
      .observations<{ plannerEdits?: RetainedEdits }>()
      .findLast(({ plannerEdits }) => plannerEdits)?.plannerEdits;
    if (!task.worktree || !task.branch || !result)
      throw new Error('Planner requires journaled edits and a prepared issue branch');
    for (const edit of result.edits) {
      signal.throwIfAborted();
      const target = edit.content === null ? null : textDigest(edit.content);
      if (editFingerprint(task.worktree, task.capture, selection.component, edit.path) === target)
        continue;
      task.edits(selection.component, 'documentation', [edit]);
      saveCheckpoint(task);
      await reconcileCheckpoint(task, signal);
    }
    return { kind: 'completed' as const, evidence: [result.report] };
  }

  /** Keep the same proposal and exact bytes on a restart at the approval gate. */
  private async proposal(
    task: HostTask,
    data: ReturnType<typeof assignment>,
    signal: AbortSignal,
    previous?: Map<string, string | null>,
  ) {
    const revision = task.capture.source.revision;
    const feedback = data.assignment.review && textDigest(JSON.stringify(data.assignment.review));
    const events = task.observations<{
      plannerProposal?: PendingProposal;
      revision?: string;
      assessment?: unknown;
    }>();
    const afterAssessment = events.slice(events.findLastIndex((event) => event.assessment) + 1);
    const prior = afterAssessment.findLast(
      (event) => event.revision === revision && event.plannerProposal?.feedback === feedback,
    )?.plannerProposal;
    if (prior) return prior;
    const proposal = await this.generate(task, data, signal, previous);
    const report = task.store(
      'goal-mapping.md',
      reportProposal(proposal, task.capture.source, [
        ...goalPatches(task, proposal, previous),
        ...data.assignment.approvedObjectives,
      ]),
    );
    const plannerProposal = { proposal, report, feedback };
    task.note({ plannerProposal, revision });
    return plannerProposal;
  }

  /** Repair distinct response findings in the original mapping and hold unchanged repetition. */
  private async generate(
    task: HostTask,
    data: ReturnType<typeof assignment>,
    signal: AbortSignal,
    previous?: Map<string, string | null>,
  ) {
    const ids = [...guideIndex(task.capture, 'goals', previous).keys()];
    const selected = plannerSelection(task.capture);
    return generatePlannerResponse(task, signal, async (diagnostic) => {
      const input = {
        ...data,
        outputSchema: plannerOutputSchema,
        assignment: { ...data.assignment, diagnostic },
      };
      const reply = await task.activate(this.agent, selected, input, signal);
      const result = validatePlannerResponse(() =>
        decodeProposal(
          reply,
          task.capture,
          ids,
          data.assignment.mode === 'human objective',
          data.assignment.verifiedRun,
          data.assignment.discovery !== undefined,
        ),
      );
      await requireActivityVerification(task, selected, signal, 'repair');
      return result;
    });
  }
}

/** Bind the recorded human authorization to the exact saved objective preimage and bytes. */
function recordObjectiveDraft(task: HostTask, draft: GuideDraft, edit: GoalPatch, report: string) {
  task.note({
    objectiveDraftAuthorization: {
      id: draft.id,
      revision: draft.revision,
      ...toCheckedEdit(edit),
      report,
    },
  });
}

/** Publish the source assessment even when there are no new objectives. */
function recordRecommendations(
  task: HostTask,
  batch: { summary: string; drafts: ObjectiveDraft[] },
  selected: ObjectiveDraft[],
  progress: TaskObserver['progress'],
) {
  const observation = { revision: task.capture.source.revision, summary: batch.summary, selected };
  if (
    !task
      .observations<{ recommendationAssessment?: typeof observation }>()
      .some(
        ({ recommendationAssessment }) =>
          JSON.stringify(recommendationAssessment) === JSON.stringify(observation),
      )
  )
    task.note({ recommendationAssessment: observation });
  progress({ phase: 'planning', message: batch.summary });
}

/** Keep identity stable across an edit and enforce the selected collection's document rules. */
function validateDraft(task: HostTask, path: string, { kind = 'goals', id, content }: GuideDraft) {
  if (guideRecord(task.capture, kind, path, content).id !== id)
    throw new Error('A guide edit must preserve its record ID');
  if (kind === 'goals') readGoal(id, content);
  else if (!splitMarkdown(content).body.trim()) throw new Error('An objective needs text');
}

/** Keep model-authored objective bytes out of the checked batch until authorized. */
async function includeObjective(
  task: HostTask,
  input: {
    proposal: Proposal;
    edits: GoalPatch[];
    previous?: Map<string, string | null>;
    data: ReturnType<typeof assignment>;
    signal: AbortSignal;
    progress: TaskObserver['progress'];
  },
) {
  const { proposal, edits, previous, data, signal, progress } = input;
  const dialogue = new Clarifications(task, plannerSelection(task.capture), signal);
  const record = objectiveEdit(task, proposal, dialogue.answers(data), edits, previous);
  record.before = previous?.get(record.path) ?? null;
  if (record.before === record.content) return true;
  if (!(await reviewObjective(task, dialogue, record, progress))) return false;
  edits.push(record);
  return true;
}

/** Retain a human decision against the exact objective patch and captured baseline. */
async function reviewObjective(
  task: HostTask,
  dialogue: Clarifications,
  edit: GoalPatch,
  progress: TaskObserver['progress'],
) {
  const patch = showPatch([edit]);
  const key = textDigest(JSON.stringify([task.capture.source.revision, edit]));
  task.note({ objectiveChangeReview: { id: key, state: 'waiting' } });
  const answer = await dialogue.decide(
    { milestone: `Objective review ${key}`, assignment: '', acceptance: [], evidence: [] },
    `Review this exact objective change. Reply approve to authorize it, or skip to decline.\n\n${patch}`,
    { accepts: (reply) => /^(approve|skip)$/i.test(reply.trim()) },
  );
  const approved = answer.trim().toLowerCase() === 'approve';
  const evidence = task.store('objective-decision.md', `Decision: ${answer}\n\n${patch}\n`);
  const state = approved ? 'approved' : 'declined';
  task.note({ objectiveChangeReview: { id: key, state, evidence } });
  progress({
    phase: 'planning',
    message: objectiveChangeMessages[state],
    evidence: [evidence],
  });
  return approved;
}

/** Keep one exact edit receipt for review, checkpointing and delivery. */
function retainEdits(task: HostTask, edits: GoalPatch[], report: string, summary?: string) {
  if (!edits.length)
    return planned(task, 'Goal mapping completed with no inventory changes.', [report]);
  task.note({ plannerEdits: { edits: edits.map(toCheckedEdit), report } satisfies RetainedEdits });
  return deliveryPlan(task, edits, report, summary);
}

/** Derive complete Planner activity input once so dialogue resumes at the same position. */
function assignment(task: HostTask, { mode, findings, approved, discovery }: Alignment) {
  const focused = discovery !== undefined;
  return {
    goal: focused
      ? task.goal
      : mode === 'recommendation'
        ? 'Align standing goals with the project’s objectives.'
        : undefined,
    assignment: {
      ...plannerAssignment(task, mode === 'objective', verifiedGoalRun(task), approved, focused),
      discovery,
      review: findings,
    },
    milestone: focused
      ? 'Align goals within the requested focus'
      : mode === 'objective'
        ? 'Map the focused objective'
        : 'Assess the standing goal inventory',
    acceptance: [],
    evidence: findings?.flatMap(({ evidence }) => evidence) ?? [],
  };
}

/** Resolve the current path for each stable goal ID before binding checked preimages. */
function goalPatches(task: TaskSession, proposal: Proposal, previous?: Map<string, string | null>) {
  const current = guideIndex(task.capture, 'goals', previous);
  const captured = previous && guideIndex(task.capture, 'goals');
  const root = guideDirectory(task.capture, 'goals');
  return proposal.changes.flatMap(({ id, content, category = 'general' }) => {
    const existing = current.get(id);
    const path = existing?.path ?? captured?.get(id)?.path ?? `${root}/${category}/${id}.md`;
    const before = existing?.content ?? null;
    const after =
      content === null || (existing && !existing.category) ? content : withGuideID(content, id);
    return before === after ? [] : [{ path, before, content: after }];
  });
}

/** Derive the current candidate bytes from successful earlier Planner writes. */
function appliedEdits(task: HostTask) {
  const edits = task
    .observations<{ plannerEdits?: RetainedEdits }>()
    .flatMap((event) => event.plannerEdits?.edits ?? []);
  const observed = new Map<string, string | null>();
  for (const { path, content } of edits.reverse()) {
    if (observed.has(path)) continue;
    const target = content === null ? null : textDigest(content);
    if (editFingerprint(task.worktree!, task.capture, selection.component, path) === target)
      observed.set(path, content);
  }
  return observed;
}

/** Record the submission with the expected disposition of each linked stable goal. */
function objectiveEdit(
  task: TaskSession,
  proposal: Proposal,
  replies: readonly HumanReply[],
  edits: readonly GoalPatch[],
  previous?: Map<string, string | null>,
): GoalPatch {
  const candidate = new Map(previous);
  for (const { path, content } of edits) candidate.set(path, content);
  const goals = new Set(guideIndex(task.capture, 'goals', candidate).keys());
  return {
    path: objectivePath(task, proposal.objectiveFile, previous),
    before: null,
    content: objectiveRecord(task, proposal, replies, goals),
  };
}

/** Bind each edit to its captured starting bytes. */
function toCheckedEdit({ path, before, content }: GoalPatch): CheckedEdit {
  return { path, expected: before === null ? null : textDigest(before), content };
}

/** Record a completed planning result at the revision it evaluated. */
function planned(task: TaskSession, summary: string, evidence: readonly string[]) {
  return { kind: 'planned' as const, commit: task.capture.source.revision, summary, evidence };
}

/** Route the exact Planner bytes through the ordinary documented milestone and independent review. */
function deliveryPlan(
  task: TaskSession,
  edits: readonly GoalPatch[],
  report: string,
  summary?: string,
): Plan {
  const id = 'exact-planner-records';
  const paths = edits.map((edit) => edit.path).join(', ');
  const changes = guideChanges(task, edits);
  const objectives = guideDirectory(task.capture, 'objectives') + '/';
  const objective = changes.find(({ path }) => path.startsWith(objectives));
  const primary = objective ?? changes[0]!;
  const focus = {
    purpose: primary.description,
    objectives: summary ? [summary] : changes.map(({ description }) => description),
    constraints: [
      objective
        ? 'Review exact journaled guide bytes and retain human authorization for objectives'
        : 'Review exact journaled goal bytes',
    ],
  };
  const criteria = [
    {
      id,
      description: `Compare the exact changes to ${paths} with ${report}${objective ? ' and any retained objective decision' : ''}.`,
    },
  ];
  const steps = guideDeliverySteps(task.capture, selection.component, id);
  return { focus, milestones: [{ id, owner: selection.component, criteria, steps }] };
}

function guideChanges(task: TaskSession, edits: readonly GoalPatch[]) {
  return edits.map(({ path, before, content }) =>
    fileChange(
      path,
      content === null ? 'D' : before === null ? 'A' : 'M',
      content ?? before ?? undefined,
      task.capture.project.knowledgeRoot,
    ),
  );
}

/** Use the ordinary checked-edit and release activities for Markdown-only delivery. */
function guideDeliverySteps(
  capture: import('../../architecture/src/index.js').Capture,
  owner: string,
  id: string,
) {
  return activities.map((activity) => {
    if (
      activity !== 'documentation' &&
      activity !== 'release' &&
      !capture.components[owner]?.activities?.[activity]
    )
      return {
        activity,
        inapplicable: `The ${owner} component has no ${activity} activity`,
        checklist: [],
      };
    const expected =
      activity === 'documentation'
        ? 'Exact checked Markdown file contents'
        : activity === 'release'
          ? 'Verified staging integration'
          : `Reviewed ${activity} disposition retaining the exact Markdown records and explaining any absent code change`;
    return { activity, checklist: [{ id: activity, criteria: [id], expected }] };
  });
}

export const plannerPlugin = {
  inject: ['agent'],
  /** Mount the Planner that supplies the task workflow's planning mode. */
  apply(context: Context) {
    context.provide('planner', new Planner(context.agent));
  },
};
