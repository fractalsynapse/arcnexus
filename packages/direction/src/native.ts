import { capturedAssignments, priorStrategy, preserveIndependent } from './prior-strategy.js';
import { workflowNames, workflowInputs } from '../../architecture/src/index.js';
import { taskRecords, workRecord, integrationInputs } from '../../execution/src/index.js';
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
  escalationReplay,
  type HostTask,
} from '../../execution/src/index.js';
import type { TaskSession } from '../../workflow/src/index.js';
import {
  assignmentPlanning,
  dependencyReview,
  type Feedback,
  type Plan,
  type StandingGoalEvidence,
} from './index.js';
import type { RevisionRequest } from './response.js';
import {
  decodeDirectorResponse,
  decodeRevisionResponse,
  linkedRevision,
  DirectorResponseError,
} from './response.js';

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
  behavior: {
    before: 'Initial observable state including any unconsumed input',
    action: 'Public operation including failure or recovery',
    after: 'Observable result and negative control on the assembled candidate',
    effects: [
      {
        capability:
          'Declared capability whose behavior must change. Trace through the final writer before dispatch. Omit unchanged effects already proven at baseline.',
        writer: 'Exact owning milestone id, either self or a direct dependency',
        criterion: 'Acceptance id on that writer proving this effect',
      },
    ],
  },
  contract:
    'optional exact registered contract file owned by this milestone when a change requires separate human approval before work; otherwise omit',
  catalogPaths: [
    'optional existing project or component YAML paths for a separate Architect-owned milestone. Use for exact catalog approval before dependent work. Omit for contracts and ordinary implementation.',
  ],
  checkpointFrom:
    'optional paused requester milestone id on its linked supplier when both contributions must build together. The supplier works from the confirmed requester checkpoint and returns its verified result into that same worktree for joint integration. Omit the requester from dependsOn and schedule the requester first until it requests this supplier.',
  contribution: 'optional declared contribution name, omitted for the default sequence',
  intent:
    'Name the observable public outcome and its negative control. For a handoff identify the consumer regression, producer input, supplier result and real return check. Verify each completed prerequisite can pass independently before ordering it.',
  dependsOn: ['required predecessor ID, or use an empty array for independent work'],
};

const historicalSteps = [
  {
    activity: 'documentation, testing, implementation, review, release (in order)',
    inapplicable: 'optional reason for inactive step',
    checklist: [{ id: 'stable id', criteria: ['criterion id'], expected: 'observable result' }],
  },
];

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
    signal.throwIfAborted();
    const { resolved, prior } = resolvePlan(task, { plan, feedback, standing }, revision, assigned);
    if (resolved) {
      await requireActivityVerification(task, selection, signal);
      return resolved;
    }
    const input = directorInput(task, assigned, feedback, standing, revision, plan);
    if (prior) Object.assign(input.assignment, { priorStrategy: prior });
    const reply = await task.activate(agent, selection, input, signal);
    const result = directorResult(reply, task, assigned, standing, plan, revision);
    if (prior) preserveIndependent(prior, result);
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

function supplierReview(plan?: Plan, finding?: Feedback) {
  if (finding?.kind === 'supplier')
    return { dependencyReview: dependencyReview(plan, finding.requester, finding.milestone) };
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
      ...(assigned && !revision && !standing && planningInputs(task)),
      ...completedSupplier(task, plan, revision),
      ...supplierReview(plan, revision?.finding),
      ...escalationReplay(task, plan, revision?.finding),
      ...(assigned && historicalPendingAssignments(plan, revision?.position)),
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

/** Identify a previously accepted supplier and the caller's actual optional verification route. */
function completedSupplier(task: HostTask, plan?: Plan, revision?: RevisionRequest) {
  if (!plan || revision?.finding.kind !== 'supplier') return;
  const { finding, position } = revision;
  const supplier = plan.milestones
    .filter((node, index) => position.accepted?.includes(node.id) ?? index < position.completed)
    .find((m) => m.id === finding.milestone && m.owner === finding.owner);
  const requester = plan.milestones.find((m) => m.id === finding.requester);
  const activity = requester?.steps[position.activities[finding.requester] ?? 0]?.activity;
  if (!supplier || !requester || !activity) return;
  return {
    completedSupplier: {
      id: supplier.id,
      owner: supplier.owner,
      catalogPaths: supplier.catalogPaths,
      link: 'Reuse the completed supplier by retaining the pending sequence when its contribution applies. Do not request an already assigned catalog path again.',
      requesterRegression: regressionRoute(task, requester.owner, activity),
    },
  };
}

/** Guide only the pending grandfathered milestones through their recorded response shape. */
function historicalPendingAssignments(
  plan: Plan | undefined,
  position?: RevisionRequest['position'],
) {
  const ids = plan?.milestones
    .slice(position?.completed)
    .filter(({ intent, id }) => intent === undefined && !position?.accepted?.includes(id))
    .map(({ id }) => id);
  if (ids?.length)
    return {
      historicalAssignments: {
        ids,
        steps: historicalSteps,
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
  const accepted = position?.accepted;
  const pending = new Set(
    plan.milestones
      .slice(completed)
      .filter((node) => !accepted?.includes(node.id))
      .map(({ id }) => id),
  );
  return {
    completed,
    ...(accepted && accepted.length !== completed && { accepted }),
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
        dependsOn: ['retain accepted dependencies; add only demonstrated prerequisites'],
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
    feedback,
    revisionContext: request && {
      acceptedPlan: request.acceptedPlan,
      retainedEvidence: request.retainedEvidence,
      position: request.position,
      finding: request.finding,
    },
  };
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
    approvedBaseline: proposal.baseline,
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
    inbox: task.inbox,
  };
}

function regressionRoute(task: HostTask, owner: string, activity: string) {
  if (activity !== 'testing') return;
  const { shell } = task.capture.inspectVerification(owner, activity).grants;
  const commands = shell.optionalChecks?.filter((command) =>
    shell.supervisedChecks?.includes(command),
  );
  if (!commands?.length || !shell.commands.includes(workflowNames.expect)) return;
  return {
    commands,
    requiredClient: workflowNames.expect + ' --stdin',
    usage: workflowInputs.expect.description,
    dispatch:
      'Direct shell execution is refused even with matching command text. Check the submitted invocation before inferring a missing grant or applicability rule.',
  };
}

/** Prefer explicit assignments, then the verified strategy of a matching clean attempt. */
function resolvePlan(
  task: HostTask,
  { plan, feedback, standing }: DirectorOptions,
  revision: RevisionRequest | undefined,
  assigned: boolean,
) {
  if (task.config.guide) return {};
  if (plan && revision && feedback?.kind === 'supplier')
    return { resolved: linkedRevision(task.capture, plan, revision) };
  if (!assigned || plan || feedback || standing || task.inbox) return {};
  const explicit = capturedAssignments(task);
  if (explicit) return { resolved: explicit };
  const prior = priorStrategy(task);
  if (prior && !prior.invalidated.length) return { resolved: { kind: 'plan', plan: prior.plan } };
  return { prior };
}

/** Keep the full import inventory in retained evidence, away from the recurring prompt. */
function planningInputs(task: HostTask) {
  const { revision, consumers, unbound } = integrationInputs(task.capture);
  if (!consumers?.length && !unbound.length) return;
  const reference = task.store(
    'integration-inputs.json',
    JSON.stringify({ revision, consumers, unbound }),
  );
  return {
    integration: {
      reference,
      unbound,
      coverage:
        'Direct relative TypeScript import sites by owner and consumer. Confirm the affected symbols before scheduling a fixture supplier. Deployed but unbound checks need separate catalog review.',
    },
  };
}
