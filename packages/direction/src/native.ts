import { taskRecords, workRecord } from '../../execution/src/index.js';
import type { Agent } from '../../agent/src/index.js';
import {
  GitHubIssueCreationFailure,
  type WorkTracker,
  legacyIssueTitleRejection,
} from '../../collaboration/src/index.js';
import {
  hostTask,
  taskWorkTracker,
  InvalidCodexResponse,
  prepareContributor,
  requireActivityVerification,
  retainedEvidence,
  type HostTask,
} from '../../execution/src/index.js';
import type { TaskSession } from '../../workflow/src/index.js';
import {
  assignmentPlanning,
  type Feedback,
  type Plan,
  type StandingGoalEvidence,
} from './index.js';
import type { RevisionRequest } from './response.js';
import {
  decodeDirectorResponse,
  decodeRevisionResponse,
  DirectorResponseError,
} from './response.js';

const responseInstructions = {
  response: 'Return one JSON object only. No code fences.',
  question:
    'When a genuine decision needs human authority, use the mapped ask-question tool and end this activation.',
};

const milestoneIdentity = {
  id: 'stable id',
  owner: 'component id',
  criteria: [
    {
      id: 'stable id',
      description: 'engineering evidence available before independent review and delivery',
    },
  ],
};

const plannedAssignment = {
  ...milestoneIdentity,
  intent: 'observable work for this accountable owner',
  dependsOn: ['earlier milestone id, or use an empty array'],
};

const historicalSteps = [
  {
    activity: 'documentation, testing, implementation, review, release (in order)',
    checklist: [{ id: 'stable id', criteria: ['criterion id'], expected: 'observable result' }],
  },
];

const historicalInstructions = {
  inapplicable:
    'For each required Step, use an empty checklist and put its reason in inapplicable as a plain string only when inactive.',
  delivery:
    'Put hosted CI, required PR review, and the observed staging merge in the Release checklist as future host observations. Reference engineering IDs there. Keep delivery observations and the independent verdict out of milestone criteria and steward work.',
};

interface DirectorOptions {
  plan?: Plan;
  feedback?: Feedback;
  standing?: StandingGoalEvidence;
}

/** Ask the Director Agent to author an initial plan or a bounded pending correction. */
export async function direct(
  agent: Agent,
  session: TaskSession,
  signal: AbortSignal,
  { plan, feedback, standing }: DirectorOptions = {},
): Promise<unknown> {
  const task = hostTask(session);
  const selection = task.capture.project.director;
  const revision = plan && feedback ? revisionRequest(task, plan, feedback) : undefined;
  const assigned = assignmentPlanning(task.capture);
  try {
    const input = directorInput(task, assigned, feedback, standing, revision, plan);
    const reply = await task.activate(agent, selection, input, signal);
    const result = directorResult(reply, task, assigned, standing, plan, revision);
    if ((result as { kind?: unknown } | null)?.kind !== 'question')
      await requireActivityVerification(task, selection, signal);
    return result;
  } catch (error) {
    directorFailure(error);
  }
}

function directorResult(
  reply: unknown,
  task: HostTask,
  assigned: boolean,
  standing?: StandingGoalEvidence,
  plan?: Plan,
  revision?: RevisionRequest,
) {
  if (plan && revision) return decodeRevisionResponse(reply, task.capture, plan, revision);
  if (assigned && (reply as { kind?: unknown } | null)?.kind === 'plan')
    return decodeDirectorResponse(reply, standing, task.capture);
  return reply;
}

/** Preserve the assessment inputs and artifact references for the selected Director activity. */
function directorInput(
  task: HostTask,
  assigned: boolean,
  feedback?: Feedback,
  standing?: StandingGoalEvidence,
  revision?: RevisionRequest,
  plan?: Plan,
) {
  return {
    assignment: {
      ...actorAssignment(task, assigned, feedback, standing, revision),
      ...(assigned && historicalPendingAssignments(plan, revision?.position.completed)),
    },
    milestone: revision
      ? 'Pending plan revision'
      : standing
        ? 'Standing goal assessment'
        : 'Initial planning',
    acceptance: [],
    evidence: revision ? revisionEvidence(revision) : retainedEvidence(task),
  };
}

/** Guide only the pending grandfathered milestones through their recorded response shape. */
function historicalPendingAssignments(plan: Plan | undefined, completed: number | undefined) {
  const ids = plan?.milestones
    .slice(completed)
    .filter(({ intent }) => intent === undefined)
    .map(({ id }) => id);
  if (ids?.length)
    return {
      historicalAssignments: {
        ids,
        instructions:
          'Reference each pending historical milestone by id and include its remaining recorded Steps. Preserve its existing scope and cursor. All distinct new assignments use intent and dependsOn with the complete host sequence.',
      },
    };
}

/** Retain complete history by reference and inline only the current finding's evidence links. */
function revisionEvidence(request: RevisionRequest) {
  const finding = request.finding;
  const evidence =
    finding.kind === 'rejection'
      ? finding.findings.flatMap(({ evidence }) => evidence)
      : finding.evidence;
  return [...new Set([request.acceptedPlan, request.retainedEvidence, ...evidence])];
}

/** Store the canonical host plan and observations without copying them into the model request. */
function revisionRequest(task: HostTask, plan: Plan, feedback: Feedback): RevisionRequest {
  const position = task.history().findLast((event) => 'position' in event);
  const finding = feedback.kind === 'plan-repair' ? feedback.original : feedback;
  if (!finding)
    throw new DirectorResponseError('Accepted-plan repair requires its original finding');
  return {
    acceptedPlan: task.store('accepted-plan.json', JSON.stringify(plan)),
    retainedEvidence: task.store('retained-evidence.json', JSON.stringify(task.observations())),
    position: pendingPosition(
      plan,
      position && 'position' in position ? position.position : undefined,
    ),
    finding,
  };
}

/** Send only pending activity cursors while retaining the complete position in host history. */
function pendingPosition(plan: Plan, position?: RevisionRequest['position']) {
  const completed = position?.completed ?? 0;
  const pending = new Set(plan.milestones.slice(completed).map(({ id }) => id));
  return {
    completed,
    activities: Object.fromEntries(
      Object.entries(position?.activities ?? {}).filter(([id]) => pending.has(id)),
    ),
  };
}

/** Preserve harness failures and give unreadable responses the normal Director repair path. */
function directorFailure(error: unknown): never {
  if (error instanceof InvalidCodexResponse)
    throw new DirectorResponseError(error.message, { cause: error });
  throw error;
}

/** Give the Director the current observation and a decision that can open engineering work. */
function directorAssignment(
  assigned: boolean,
  feedback?: Feedback,
  standing?: StandingGoalEvidence,
  request?: RevisionRequest,
) {
  const assignment = directorAssignmentBase(assigned, feedback, request);
  return standing ? standingAssignment(assignment, standing) : assignment;
}

/** Add standing-goal assessment evidence and its required response shape. */
function standingAssignment(
  assignment: ReturnType<typeof directorAssignmentBase>,
  standing: StandingGoalEvidence,
) {
  return {
    ...assignment,
    standingGoal: {
      revision: standing.revision,
      recentChanges: standing.recentChanges,
      verifiedRun: standing.run,
      requiresRun: standing.requiresRun,
      instructions:
        'Assess all measures on this staging revision using local MCP. Look for uncovered requirements, stale tests, and regressions from other goals. Distinguish test source from a verified execution result. If current evidence cannot establish a measure, plan the applicable checks through existing steward activities. Return satisfied only with a rationale and evidence for each measure. Quote exact excerpts from tracked files that actually establish the outcome. For observed runs, cite the matching verified run by id and explain which check or independently reviewed criterion supports a specific measure. If requiresRun is true, a valid verified run citation is required. A passing repository suite does not prove an unexercised live behavior. Ask a human question when a genuine decision is needed.',
    },
    satisfied: {
      kind: 'satisfied',
      summary: 'Why each requirement and measure warrants no work on this revision',
      evidence: [
        { path: 'tracked file path', quote: 'exact meaningful excerpt from the file' },
        {
          run: 'verified run id',
          operation: 'observed operation id, or use criterion or delivery: true',
        },
      ],
    },
  };
}

/** Show only fields the Director may supply for this planning format. */
function directorMilestones(assigned: boolean, revised: boolean) {
  const current = assigned
    ? {
        id: 'existing accepted milestone id',
        intent: 'optional revised intent',
        dependsOn: ['retain accepted dependencies; add earlier prerequisites when needed'],
      }
    : { id: 'existing accepted milestone id', steps: historicalSteps };
  const added = {
    ...(assigned ? plannedAssignment : { ...milestoneIdentity, steps: historicalSteps }),
    ...(revised && { id: 'new distinct milestone id' }),
  };
  return revised ? [current, added] : [added];
}

/** Build shared Director fields without adding standing-goal context. */
function directorAssignmentBase(assigned: boolean, feedback?: Feedback, request?: RevisionRequest) {
  return {
    ...responseInstructions,
    ...(!assigned && historicalInstructions),
    plan: {
      kind: 'plan',
      plan: {
        ...(!request && {
          focus: {
            purpose: 'Standalone tracking issue title naming the specific outcome or problem',
            objectives: ['Current gap, who it affects, and what the accepted work will accomplish'],
            constraints: ['Boundaries the next steward must preserve'],
          },
        }),
        milestones: directorMilestones(assigned, Boolean(request)),
      },
    },
    revision: revisionInstructions(assigned, feedback, Boolean(request)),
    feedback,
    revisionContext: request && {
      acceptedPlan: request.acceptedPlan,
      retainedEvidence: request.retainedEvidence,
      position: request.position,
      finding: request.finding,
    },
  };
}

/** Tell the Director which portions of the sequence the current feedback can change. */
function revisionInstructions(assigned: boolean, feedback?: Feedback, bounded = false): string {
  if (feedback?.kind === 'plan-repair') {
    const boundary = bounded
      ? 'Correct only the pending Director response.'
      : 'Correct the complete initial plan response.';
    const evidence = bounded ? 'the immutable retained-evidence index' : 'Evidence';
    return `${boundary} Use the exact diagnostic in feedback.diagnostic. Find the rejected reply in ${evidence}. Use feedback.original for the original finding when present. ${revisionInstructions(assigned, feedback.original, bounded)}`;
  }
  const assignment = assigned
    ? 'State the assignment intent, accountable owner, stable criteria and earlier dependencies. The host attaches the complete captured activity sequence. Never supply activity selections or dispositions.'
    : 'Return a complete plan. For each milestone, include all five Steps and mark inactive Steps inapplicable with a reason.';
  if (!feedback)
    return `Plan the smallest sufficient changes for the goal. Bind each measure to a runnable check and the owner of the changed public boundary. For a public interface change, inspect the captured revision for producers, consumers, strict decoders, generated types and test fixtures. Identify their owners and the checks that build across those boundaries. Schedule compatible supplier changes before any assignment that depends on them, including runtime fixtures and migration registration. Reuse accepted evidence where it matches. Keep the scope, owner and acceptance explicit. ${assignment}`;
  const preserve = bounded
    ? assigned
      ? `Return all pending assignments and omit completed assignments and Focus. Existing assignments allow id, revised intent and dependencies. Preserve accepted dependencies. Supply owner and criteria only for distinct new assignments. ${assignment}`
      : 'Return the complete pending milestone sequence, omitting completed milestones and Steps. The host retains the accepted plan and completed outcomes. For each existing milestone, return only id and Steps after its committed position; omit owner and criteria because the host restores their immutable accepted values. For each new milestone, include owner, criteria and all five Steps. Activate only activities with distinct work or evidence required by the finding; mark other Steps inapplicable with a reason.'
    : assignment;
  if (feedback.kind === 'supplier') {
    if (feedback.failedCheck)
      return `${preserve} Add a fresh correction milestone owned by feedback.owner before feedback.requester. ${assigned ? 'Use the retained exit and log to state the required correction.' : 'Activate feedback.failedCheck.activity so the steward can diagnose the retained exit and log and correct the work.'} Reference the original engineering criteria. The host reruns the original check before the paused activity resumes.`;
    return `${preserve} Put runnable work for feedback.owner before feedback.requester so that work can finish before the paused activity resumes. Move the existing supplier if feedback.milestone links its qualifying accepted criterion, or reuse it if complete. Give distinct correction work its own milestone, even when the requester and supplier have the same owner.`;
  }
  if (feedback.kind === 'rejection')
    return `${preserve} Append correction milestones with the original owner, criterion ID and description.`;
  if (feedback.kind === 'escalation')
    return `${preserve} Review the missing information or invalidated assumption, affected criteria and retained evidence. Resolve it from captured authority when possible. Use the mapped ask-question tool if the decision needs human authority.`;
  return `${preserve} Resume the pending work using the recorded answer.`;
}

/** Observe the task's hosted issue before creating or reusing its tracking identity. */
export async function track(
  session: TaskSession,
  signal: AbortSignal,
  binding?: (remote: string, signal: AbortSignal) => WorkTracker,
): Promise<string> {
  const task = hostTask(session);
  taskRecords(task).admit();
  const contributor = await prepareContributor(task, signal);
  if (contributor) return contributor;
  const tracker = taskWorkTracker(task, signal, binding);
  const recorded = task.observations<IssueObservation>();
  const prior = recorded.findLast(({ issue }) => issue)?.issue;
  if (prior) return (await tracker.read(prior)).id;
  return trackWork(task, tracker, recorded);
}

/** Reconcile uncertain work tracking against the same task identity before issuing another write. */
async function trackWork(
  task: HostTask,
  tracker: WorkTracker,
  recorded: readonly IssueObservation[],
) {
  const { taskID, goalID } = task.guide && task.parent ? task.parent : task;
  const existing = await tracker.find(taskID, goalID);
  if (existing) {
    task.note({ issue: existing.id, workRecord: existing });
    return existing.id;
  }
  if (uncertainIssueCreation(recorded, taskID))
    throw new Error('The work tracker has yet to confirm whether the issue was created.');
  const record = workRecord(task, taskID);
  task.note({ issueIntent: taskID });
  const created = await tracker
    .open(record.text, taskID, goalID, (record.fields.subject ?? record.fields.summary)!)
    .catch((error: unknown) => recordIssueCreationFailure(task, error));
  task.note({ issue: created.id, workRecord: created });
  taskRecords(task).written(record);
  return created.id;
}

interface IssueObservation {
  issue?: string;
  issueIntent?: string;
  issueRejected?: boolean;
  outcome?: { kind?: string; reason?: string };
}

/** Check GitHub first and retry only an issue request known to have been rejected. */
function uncertainIssueCreation(events: readonly IssueObservation[], taskID: string) {
  const pending = events.findLastIndex(({ issueIntent }) => issueIntent === taskID);
  if (pending < 0) return false;
  return !events
    .slice(pending + 1)
    .some(
      ({ issueRejected, outcome }) =>
        issueRejected === true ||
        (outcome?.kind === 'failed' && legacyIssueTitleRejection(outcome.reason ?? '')),
    );
}

/** Record raw diagnostics as evidence rather than incorporating them into timeline prose. */
function recordIssueCreationFailure(task: HostTask, error: unknown): never {
  if (error instanceof GitHubIssueCreationFailure) {
    const diagnostic = error.cause instanceof Error ? error.cause.message : String(error.cause);
    const evidence = task.store('issue-creation-error.log', diagnostic);
    task.note({ issueRejected: error.rejected, issueCreationEvidence: evidence });
  }
  throw error;
}

/** Give Direction approved prerequisite outcomes while keeping the exact protected writes host-owned. */
function architectureDirective(task: HostTask) {
  const approved = task.guide;
  if (!approved) return;
  const { proposal } = approved;
  const prior = task
    .observations<{ architectureAuthority?: { id: string; report: string } }>()
    .findLast(
      ({ architectureAuthority }) => architectureAuthority?.id === proposal.id,
    )?.architectureAuthority;
  const report =
    prior?.report ?? task.store('approved-architecture.json', JSON.stringify(approved));
  if (!prior) task.note({ architectureAuthority: { id: proposal.id, report } });
  return {
    purpose: proposal.purpose,
    consequences: proposal.consequences,
    implementation: proposal.implementation,
    assignments: proposal.assignments,
    exactProposal: report,
    hostApplication:
      'The Architect’s exact batch is already committed. Use each approved assignment ID and owner as the corresponding milestone ID and owner, with its dependencies before it. The host obtains separate approval of steward-owned protected files and commits them before milestone work. Keep existing supplier IDs and dependencies for approved interface checkpoints. Describe the assembled checks in acceptance; the host binds the supplier’s complete declared compatibility sequence and can move it after the producer checkpoint. Schedule a read-only architecture review when there are no assignments.',
  };
}

/** Combine normal planning with verified prerequisite outcomes and any read-only question. */
function actorAssignment(
  task: HostTask,
  assigned: boolean,
  feedback?: Feedback,
  standing?: StandingGoalEvidence,
  revision?: RevisionRequest,
) {
  return {
    ...directorAssignment(assigned, feedback, standing, revision),
    architecture: architectureDirective(task),
    inbox: task.inbox && {
      ...task.inbox,
      instructions:
        'Answer this question completely through read-only steward review. Include the requested owner and require a complete answer. No source changes are authorized for an inbox contribution.',
    },
  };
}
