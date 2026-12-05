import { isDeepStrictEqual } from 'node:util';
import { AgentActivityHold } from '../../agent/src/index.js';
import {
  Architecture,
  operationID,
  type ArchitectureAssignment,
  type ArchitectureRecord,
  type Capture,
} from '../../architecture/src/index.js';
import { bindAssignmentSequence, type Milestone, type Plan } from '../../direction/src/index.js';
import { team } from '../../team/src/index.js';
import { localRepairTargets, type ActivityCheckpoint } from '../../workflow/src/index.js';
import { appliedArchitecture } from './architecture-edits.js';
import { validateRetainedActivities } from './architecture-adoption.js';
import { requiresArchitectureApproval } from './edits.js';
import type { HostTask } from './index.js';
import { git, gitBlob, gitChangedPaths } from './git.js';

/** Bind only the approved supplier to its captured compatibility activities. */
export function bindApprovedAssignments(task: HostTask, plan: Plan): Plan {
  const assignments = task.guide?.proposal.assignments;
  if (!assignments?.some(({ handoff }) => handoff)) return plan;
  const milestones = plan.milestones.map((milestone) => {
    const handoff = assignments.find(
      ({ id, owner }) => id === milestone.id && owner === milestone.owner,
    )?.handoff;
    if (!handoff || milestone.handoff || milestone.intent === undefined) return milestone;
    return bindAssignmentSequence(task.capture, {
      ...milestone,
      intent: milestone.intent,
      dependsOn: milestone.dependsOn ?? [],
      handoff,
    });
  });
  return { ...plan, milestones };
}

/** Preserve approved prerequisites, allowing only a verified partial dependency to move. */
export function validateAssignmentPlan(task: HostTask, plan: Plan) {
  const assignments = task.guide?.proposal.assignments ?? [];
  for (const milestone of plan.milestones) {
    const approved = assignments.find(
      ({ id, owner }) => id === milestone.id && owner === milestone.owner,
    )?.handoff;
    if (!isDeepStrictEqual(milestone.handoff, approved) || (milestone.checkpoint && !approved))
      throw new Error(`Unapproved interface checkpoint for ${milestone.id}`);
  }
  for (const { id, owner, dependsOn, handoff } of assignments) {
    const position = plan.milestones.findIndex((milestone) => milestone.id === id);
    const milestone = plan.milestones[position];
    if (milestone?.owner !== owner)
      throw new Error(`Director must schedule approved assignment ${id} for ${owner}`);
    if (milestone.checkpoint) verifyHandoff(task, milestone, milestone.checkpoint);
    for (const dependency of dependsOn) {
      const earlier = plan.milestones.findIndex((milestone) => milestone.id === dependency);
      if (earlier >= 0 && earlier < position) continue;
      if (earlier >= 0 && milestone.checkpoint && handoff?.from === dependency) continue;
      throw new Error(`Assignment ${dependency} must precede ${id}`);
    }
  }
}

/** Require committed, confirmed producer inputs before scheduling its existing supplier. */
export function confirmHandoff(task: HostTask, supplier: Milestone) {
  const worktree = task.worktree;
  if (!worktree) throw new Error('Interface checkpoint requires a prepared workspace');
  const revision = git(worktree, 'rev-parse', 'HEAD');
  const handoff = verifyHandoff(task, supplier, revision);
  const previous = supplier.checkpoint;
  if (previous && previous !== revision) {
    git(worktree, 'merge-base', '--is-ancestor', previous, revision);
    const changed = new Set(gitChangedPaths(worktree, previous, revision));
    if (!handoff.paths.some((path) => changed.has(path)))
      throw new Error(
        `A replacement checkpoint for ${supplier.id} must change an approved producer input`,
      );
  }
  return revision;
}

function verifyHandoff(task: HostTask, supplier: Milestone, revision: string) {
  const handoff = approvedAssignment(task, supplier)?.handoff;
  const worktree = task.worktree;
  if (!handoff || !worktree || !isDeepStrictEqual(handoff, supplier.handoff))
    throw new Error(`Unapproved interface checkpoint for ${supplier.id}`);
  if (!task.observations<{ confirmed?: string }>().some(({ confirmed }) => confirmed === revision))
    throw new Error(`Producer checkpoint for ${supplier.id} has no confirmed commit`);
  git(worktree, 'merge-base', '--is-ancestor', revision, 'HEAD');
  const changed = new Set(gitChangedPaths(worktree, task.guide!.proposal.baseline, revision));
  for (const path of handoff.paths) {
    if (!changed.has(path))
      throw new Error(`Producer ${handoff.from} must commit ${path} before ${supplier.id} can run`);
    gitBlob(worktree, `${revision}:${path}`);
  }
  return handoff;
}

/** Read only the assignment for the admitted milestone from the exact approved guide. */
export function approvedAssignment(task: HostTask, milestone: Milestone) {
  return task.guide?.proposal.assignments?.find(
    ({ id, owner }) => id === milestone.id && owner === milestone.owner,
  );
}

/** Keep a compatibility supplier's checked writes inside its exact approved targets. */
export function requireCompatibilityWrite(
  task: HostTask,
  milestone: string | undefined,
  path: string,
) {
  const approved =
    milestone && task.guide?.proposal.assignments?.find(({ id }) => id === milestone);
  if (
    approved &&
    approved.handoff &&
    !approved.implementationPaths.some((target) => path === target || path.startsWith(target + '/'))
  )
    throw new Error(
      `Compatibility supplier ${approved.id} cannot edit outside its approved paths: ${path}`,
    );
}

/** Keep activities with pending bindings out of the harness while prerequisite work can proceed. */
export function requireAdoptedBindings(task: HostTask, milestone: Milestone, activity: string) {
  const guide = task.guide?.proposal;
  if (!guide || !task.worktree) return;
  const assignment = approvedAssignment(task, milestone);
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
    operations: mapping.operations.map((binding) => [
      binding,
      capture.operations[operationID(binding)],
    ]),
    verification: mapping.verification,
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
    capture.components[milestone.owner]?.activities[activity]?.operations.some(
      (binding) => capture.operations[operationID(binding)]?.tool === 'edit',
    ),
  );
}
