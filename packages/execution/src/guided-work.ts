import type { ArchitectureAssignment } from '../../architecture/src/review.js';
import { AgentActivityHold } from '../../agent/src/index.js';
import {
  Architecture,
  assertCatalogReview,
  canEdit,
  type ArchitectureRecord,
  type Capture,
} from '../../architecture/src/index.js';
import type { Milestone, Plan } from '../../direction/src/index.js';
import { team } from '../../team/src/index.js';
import { localRepairTargets, type ActivityCheckpoint } from '../../workflow/src/index.js';
import { appliedArchitecture } from './architecture-edits.js';
import { validateRetainedActivities } from './architecture-adoption.js';
import { requiresArchitectureApproval } from './edits.js';
import type { HostTask } from './index.js';
import { git, gitChangedPaths } from './git.js';

/** Preserve the exact approved assignment IDs, accountable owners and prerequisite order. */
export function validateAssignmentPlan(task: HostTask, plan: Plan) {
  const assignments = task.guide?.proposal.assignments;
  if (!assignments?.length) return;
  for (const { id, owner, dependsOn } of assignments) {
    const position = plan.milestones.findIndex((milestone) => milestone.id === id);
    if (plan.milestones[position]?.owner !== owner)
      throw new Error(`Director must schedule approved assignment ${id} for ${owner}`);
    for (const dependency of dependsOn) {
      const earlier = plan.milestones.findIndex((milestone) => milestone.id === dependency);
      if (earlier < 0 || earlier >= position)
        throw new Error(`Assignment ${dependency} must precede ${id}`);
    }
  }
}

/** Read only the assignment for the admitted milestone from the exact approved guide. */
export function approvedAssignment(task: HostTask, milestone: Milestone) {
  return task.guide?.proposal.assignments?.find(
    ({ id, owner }) => id === milestone.id && owner === milestone.owner,
  );
}

/** Resolve only the exact verification review recorded with a durable Host cursor. */
export function stagedReview(task: HostTask, id: string) {
  for (const event of task.history().slice().reverse()) {
    if ('position' in event && event.verificationReview?.stage.id === id)
      return event.verificationReview;
  }
}

/** Recover review scope only from the accepted plan or the admitted parent guide. */
export function stewardAssignment(task: HostTask, id: string): ArchitectureAssignment | undefined {
  const guided = task.guide?.proposal.assignments?.find((m) => m.id === id);
  const scheduled = task
    .history()
    .findLast((event) => 'plan' in event)
    ?.plan.milestones.find((m) => m.id === id);
  const review = stagedReview(task, id);
  if (review && (scheduled || guided)) throw new Error('Verification review identity reused');
  const milestone = scheduled ?? review?.stage;
  if (!milestone?.contract && !milestone?.catalogPaths) return guided;
  const { owner, intent, dependsOn } = milestone;
  if (!intent) throw new Error('Missing protected assignment intent: ' + id);
  const protectedPaths = reviewPaths(task, milestone, guided);
  return (
    guided ?? {
      id,
      owner,
      purpose: intent,
      protectedPaths,
      implementationPaths: [],
      dependsOn: [...(dependsOn ?? [])],
    }
  );
}

function reviewPaths(
  task: HostTask,
  { catalogPaths, contract, owner, id }: Milestone,
  guided?: ArchitectureAssignment,
) {
  const { capture } = task.config;
  if (catalogPaths) {
    if (task.guide || contract !== undefined)
      throw new Error('Invalid catalog review scope: ' + id);
    assertCatalogReview(capture, owner, catalogPaths);
    return [...catalogPaths];
  }
  const registered = capture.contracts.filter((entry) => entry.file === contract);
  if (
    !contract ||
    registered.length !== 1 ||
    registered[0]?.owner !== owner ||
    (guided && (guided.owner !== owner || !guided.protectedPaths.includes(contract)))
  )
    throw new Error('Invalid registered contract assignment: ' + id);
  return [contract];
}

/** Keep activities with pending bindings out of the harness while prerequisite work can proceed. */
export function requireAdoptedBindings(task: HostTask, milestone: Milestone, activity: string) {
  const guide = task.guide?.proposal;
  if (!guide && !milestone.contract && !milestone.catalogPaths) return;
  const assignment = stewardAssignment(task, milestone.id);
  if (milestone.contract && !assignment?.protectedPaths.includes(milestone.contract))
    throw new Error('Unbound contract review');
  if (!task.worktree) throw new Error('Missing assignment worktree');
  if (assignment?.protectedPaths.length) requireCommittedApproval(task, assignment);
  const { owner } = milestone;
  const head = git(task.worktree, 'rev-parse', 'HEAD');
  if (task.capture.source.revision === head) return;
  const committed = new Architecture().capture(task.config.capture.source.root, head);
  validateRetainedActivities(task, committed);
  const before = bindings(task.capture, owner, activity);
  const after = bindings(committed, owner, activity);
  if (before !== after)
    throw new AgentActivityHold(
      `Approved bindings for ${owner}/${activity} are waiting for implementation and adoption`,
      task.evidence.slice(),
    );
}

/** Fail closed if an activity reaches native execution without its required approval checkpoint. */
function requireCommittedApproval(task: HostTask, assignment: ArchitectureAssignment) {
  const records = task.observations<{ architectureProposal?: ArchitectureRecord }>();
  const committed = records.some(
    ({ architectureProposal }) =>
      architectureProposal?.proposal.contribution?.assignment === assignment.id &&
      appliedArchitecture(task, architectureProposal.proposal.id),
  );
  if (!committed) throw new Error(`Missing committed steward approval for ${assignment.id}`);
}

function bindings(capture: Capture, owner: string, activity: string) {
  const mapping = capture.components[owner]?.activities[activity];
  if (!mapping) return;
  return JSON.stringify({
    executor: mapping.executor,
    profile: mapping.profile ? capture.profiles[mapping.profile] : undefined,
    grants: capture.inspectVerification(owner, activity).grants,
    scripts: capture.inspectVerification(owner, activity).scripts,
  });
}

/** Require real candidate source changes before considering declared implementation available. */
export function validateAssignmentImplementation(
  task: HostTask,
  assignments: readonly ArchitectureAssignment[],
) {
  const [missing] = missingImplementation(task, assignments);
  if (missing)
    throw new Error(`Missing committed implementation for ${missing.assignment}: ${missing.path}`);
}

function missingImplementation(task: HostTask, assignments: readonly ArchitectureAssignment[]) {
  const targets = assignments.flatMap(({ id, owner, implementationPaths }) =>
    implementationPaths.map((path) => ({ assignment: id, owner, path })),
  );
  if (!targets.length) return [];
  const capture = task.config.capture;
  const baseline = task.guide?.proposal.baseline ?? capture.source.revision;
  const changes = gitChangedPaths(task.worktree!, baseline, 'HEAD');
  const components = Object.values(capture.components);
  return targets.filter(
    ({ owner, path }) =>
      !changes.some((changed) => {
        if (changed === path) return true;
        if (!changed.startsWith(path + '/') || requiresArchitectureApproval(capture, changed))
          return false;
        const ownership = team.ownerFor(components, changed);
        return ownership.kind === 'owned' && ownership.owner.id === owner;
      }),
  );
}

/** Send a failed completion check to Run's normal same-owner activity repair. */
export function assignmentImplementationRepair(
  task: HostTask,
  milestone: Milestone,
): ActivityCheckpoint | undefined {
  const assignment = approvedAssignment(task, milestone);
  if (!assignment) return;
  const paths = missingImplementation(task, [assignment]).map(({ path }) => path);
  if (!paths.length) return;
  const reason = `Approved implementation is missing from the committed candidate: ${paths.join(', ')}. Supply the required work at the approved paths and preserve existing valid evidence.`;
  const target = implementationRepairActivity(task.capture, milestone);
  if (!target) throw new AgentActivityHold(reason, task.evidence.slice());
  const index = milestone.steps.findLastIndex(
    ({ activity, inapplicable }) =>
      !inapplicable && (milestone.intent !== undefined || activity !== 'release'),
  );
  const step = milestone.steps[index]?.activity;
  if (!step) throw new AgentActivityHold(reason, task.evidence.slice());
  const evidence = task.store(
    'assignment-implementation.json',
    JSON.stringify({ assignment: assignment.id, paths }),
  );
  return {
    milestone: milestone.id,
    owner: milestone.owner,
    index,
    step,
    outcome: { kind: 'repair', activity: target, reason, evidence: [evidence] },
  };
}

/** Rewind a new assignment to its first captured activity that can write owned implementation. */
function implementationRepairActivity(capture: Capture, milestone: Milestone) {
  if (milestone.intent === undefined) return 'implementation';
  return localRepairTargets(capture, milestone, milestone.steps.length - 1).find((activity) =>
    canEdit(capture, milestone.owner, activity),
  );
}
