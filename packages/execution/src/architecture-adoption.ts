import { validateContributorOwnership } from './contributor-import.js';
import { join } from 'node:path';
import { validateProposalCatalog } from '../../architecture/src/proposal-catalog.js';
import {
  Architecture,
  validateCapture,
  type ArchitectureProposal,
  type Capture,
} from '../../architecture/src/index.js';
import { team } from '../../team/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import {
  appliedArchitecture,
  approvedArchitecture,
  applyArchitecture,
} from './architecture-edits.js';
import { validateAssignmentImplementation } from './guided-work.js';
import { checkCommand, validateCheckExecutable } from './check.js';
import { git, gitChangedPaths, gitSource } from './git.js';
import { requiresArchitectureApproval } from './edits.js';
import type { HostTask } from './index.js';
import type { ArchitectureAdoption } from './landed-authority.js';

interface Adoption {
  architectureAdoption?: ArchitectureAdoption;
  architecturePending?: { id: string; head: string; diagnostic: string };
}

/** Apply exact approved guides and adopt a coherent committed architecture only between activities. */
export async function refreshArchitecture(
  task: HostTask,
  id: string,
  signal: AbortSignal,
  required = true,
) {
  const { proposal, receipt } = approvedArchitecture(task, id);
  if (!task.worktree) throw new Error('Architecture adoption requires its prepared worktree');
  validateAuthority(task, proposal);
  if (task.parent) validateProposalCatalog(task.parent.capture, proposal.files);
  await applyArchitecture(task, id, signal);
  const head = git(task.worktree, 'rev-parse', 'HEAD');
  try {
    if (required) validateStewardApprovals(task, proposal);
    validateAssignmentImplementation(task, proposal.assignments ?? []);
    const capture = new Architecture().capture(task.config.capture.source.root, head);
    validateAuthority(task, proposal, capture);
    validateRetainedWork(task, capture);
    if (task.capture.source.revision === head) return true;
    validateCapture(capture);
    await validateAvailability(task, capture, signal);

    const prior = task
      .observations<Adoption>()
      .findLast((event) => event.architectureAdoption?.revision === head)?.architectureAdoption;
    return adoptCapture(task, capture, id, receipt, prior);
  } catch (error) {
    return pending(task, id, head, error, required);
  }
}

/** Persist the approved transition before switching the next request, while making recorded replay idempotent. */
function adoptCapture(
  task: HostTask,
  capture: Capture,
  id: string,
  receipt: string,
  prior: Adoption['architectureAdoption'],
) {
  if (task.capture.source.revision === capture.source.revision) return true;
  if (!prior)
    task.note({
      architectureAdoption: {
        id,
        before: task.capture.source.revision,
        revision: capture.source.revision,
        receipt,
        runtime: {
          executable: process.execPath,
          entrypoint: process.argv[1],
          node: process.version,
        },
      },
    });
  task.capture = capture;
  return true;
}

/** Preserve an exact prerequisite diagnostic without letting an unavailable declaration become authority. */
function pending(task: HostTask, id: string, head: string, error: unknown, required: boolean) {
  const diagnostic = error instanceof Error ? error.message : String(error);
  const prior = task
    .observations<Adoption>()
    .findLast((event) => event.architecturePending)?.architecturePending;
  if (!prior || prior.id !== id || prior.head !== head || prior.diagnostic !== diagnostic)
    task.note({ architecturePending: { id, head, diagnostic } });
  if (required)
    throw new Error(`Architecture prerequisite unavailable: ${diagnostic}`, { cause: error });
  return false;
}

/** Check executable availability in the actual confined environment; full behavioral acceptance remains mandatory. */
async function validateAvailability(task: HostTask, capture: Capture, signal: AbortSignal) {
  const worktree = task.worktree!;
  for (const component of team.list(capture.components)) {
    for (const [activity, mapping] of Object.entries(component.activities)) {
      for (const binding of mapping.operations) {
        const id = typeof binding === 'string' ? binding : binding.operation;
        if (!capture.operations[id]?.command) continue;
        const command = checkCommand(capture, worktree, id, component.id, activity);
        const result = await validateCheckExecutable(
          command,
          worktree,
          task.config.common,
          join(capture.source.root, 'node_modules'),
          task.artifact('operation-availability.log'),
          signal,
        );
        task.note({ operationAvailability: { id, owner: component.id, activity, ...result } });
        if (result.status !== 0)
          throw new Error(
            `Unavailable operation executable: ${id} (${command.executable}); exit ${result.status}; ${result.stderr || result.stdout}; evidence: ${result.log}`,
          );
      }
    }
  }
}

/** Reject any authority mutation outside reviewed bytes, including candidate-added native instructions. */
function validateAuthority(task: HostTask, proposal: ArchitectureProposal, next?: Capture) {
  const before = task.config.capture;
  const changed = gitChangedPaths(task.worktree!, proposal.baseline, 'HEAD');
  const files = new Map(
    [proposal, ...appliedStewardProposals(task)].flatMap((batch) =>
      batch.files.map((file) => [file.path, file] as const),
    ),
  );
  for (const path of changed) {
    if (
      !requiresArchitectureApproval(before, path) &&
      !(next && requiresArchitectureApproval(next, path))
    )
      continue;
    const file = files.get(path);
    if (!file) throw new Error(`Unapproved architecture or guidance change: ${path}`);
    const actual = git(task.worktree!, 'ls-tree', 'HEAD', '--', path)
      ? gitSource(task.worktree!, 'HEAD', path)
      : null;
    if (actual !== file.content) throw new Error(`Approved architecture contents changed: ${path}`);
  }
}

/** Include only independently approved steward stages already committed on this branch. */
function appliedStewardProposals(task: HostTask) {
  return task
    .observations<{ architectureProposal?: { proposal: ArchitectureProposal } }>()
    .flatMap(({ architectureProposal }) => {
      const id = architectureProposal?.proposal.contribution && architectureProposal.proposal.id;
      return id && appliedArchitecture(task, id) ? [approvedArchitecture(task, id).proposal] : [];
    });
}

function validateStewardApprovals(task: HostTask, proposal: ArchitectureProposal) {
  const approved = new Set(
    appliedStewardProposals(task).map(({ contribution }) => contribution!.assignment),
  );
  for (const assignment of proposal.assignments ?? [])
    if (assignment.protectedPaths.length && !approved.has(assignment.id))
      throw new Error(`Missing committed steward approval for ${assignment.id}`);
}

/** Revalidate the accepted pending activities and actual checked owners without reconstructing the plan. */
export function validateRetainedWork(task: HostTask, capture: Capture) {
  validateContributorOwnership(task, capture);
  const events = task.history();
  const plan = events.findLast((event) => 'plan' in event)?.plan as Plan | undefined;
  const position = events.findLast((event) => 'position' in event)?.position;
  for (const milestone of plan?.milestones.slice(position?.completed ?? 0) ?? []) {
    for (const step of milestone.steps.slice(position?.activities[milestone.id] ?? 0)) {
      if (step.inapplicable || step.activity === 'release') continue;
      if (
        !team.list(capture.components, { component: milestone.owner, activity: step.activity })
          .length
      )
        throw new Error(
          `Accepted pending activity is unavailable: ${milestone.owner}/${step.activity}`,
        );
    }
  }
  const edits = task.observations<{ owner?: string; editIntent?: { path: string }[] }>();
  for (const event of edits) {
    for (const edit of event.editIntent ?? []) {
      const owner = team.ownerFor(team.list(capture.components), edit.path);
      if (owner.kind !== 'owned' || owner.owner.id !== event.owner)
        throw new Error(`Retained checked owner changed: ${edit.path} (${event.owner})`);
    }
  }
}
