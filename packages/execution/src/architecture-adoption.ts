import { prospectiveChecks } from './verification-prerequisite.js';
import { validateContributorOwnership } from './contributor-import.js';
import { ActivationTools } from './activation-tools.js';
import { validateProposalCatalog } from '../../architecture/src/proposal-catalog.js';
import { AgentActivityHold } from '../../agent/src/index.js';
import {
  Architecture,
  validateCapture,
  type ArchitectureProposal,
  type ActivityAuthority,
  type Capture,
} from '../../architecture/src/index.js';
import { team } from '../../team/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import { adoptedActivityPlan } from '../../workflow/src/adopted-activity-plan.js';
import {
  appliedArchitecture,
  approvedArchitecture,
  applyArchitecture,
} from './architecture-edits.js';
import { validateAssignmentImplementation } from './guided-work.js';
import { withCommandProbes, type CommandProbe } from './project-tools.js';
import { candidateContext } from './run-check.js';
import { taskCommands } from './task-commands.js';
import { probeDevelopmentCompose } from './development-stack.js';
import { git, gitChangedPaths, gitSource } from './git.js';
import { requiresArchitectureApproval } from './edits.js';
import type { HostTask } from './index.js';
import { requireUnchangedAuthority, type ArchitectureAdoption } from './landed-authority.js';

interface Adoption {
  architectureAdoption?: ArchitectureAdoption;
  architecturePending?: { id: string; head: string; diagnostic: string };
}

/** Keep an incompatible recorded activity prefix at its adoption boundary. */
class RetainedActivityAuthorityHold extends AgentActivityHold {}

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
    const capture = adoptionCapture(task, proposal, head);
    validateAuthority(task, proposal, capture);
    validateRetainedWork(task, capture);
    validateAssignmentImplementation(task, proposal.assignments ?? []);
    if (task.capture.source.revision === capture.source.revision) return true;
    validateCapture(capture);
    await validateAvailability(task, capture, signal);

    return adoptCapture(task, capture, id, receipt);
  } catch (error) {
    return pending(task, id, head, error, required);
  }
}

/** Ordinary work after a contract approval does not advance the authority for producer checks. */
function adoptionCapture(task: HostTask, proposal: ArchitectureProposal, head: string) {
  const architecture = new Architecture();
  const root = task.config.capture.source.root;
  const candidate = architecture.capture(root, head);
  if (!proposal.contribution || task.guide) return candidate;
  const applied = appliedArchitecture(task, proposal.id);
  if (!applied) throw new Error('Missing committed contract approval');
  if (applied === head) return candidate;
  const authority =
    retainedSuccessor(task, proposal, applied) ?? architecture.capture(root, applied);
  requireUnchangedAuthority(authority, candidate);
  return authority;
}

const approved = new WeakMap<HostTask, Capture>();

/** Resume an earlier assignment without rolling back a later, independently adopted checkpoint. */
function retainedSuccessor(task: HostTask, proposal: ArchitectureProposal, applied: string) {
  const current = approved.get(task);
  if (!current || current !== task.capture) return;
  const { revision, root } = current.source;
  if (revision === applied || git(root, 'merge-base', applied, revision) !== applied) return;
  const events = task.observations<Adoption>();
  const latest = events.findLast((e) => e.architectureAdoption)?.architectureAdoption;
  if (!latest || latest.revision !== revision || appliedArchitecture(task, latest.id) !== revision)
    return;
  const earlier = events.some(
    ({ architectureAdoption: entry }) => entry?.id === proposal.id && entry.revision === applied,
  );
  if (!earlier) return;
  const changed = new Set(gitChangedPaths(root, applied, revision));
  if (
    proposal.files.some(
      (file) => changed.has(file.path) && file.path !== current.project.contractRegistry,
    )
  )
    throw new Error('Retained steward scope changed after approval');
  return current;
}

/** Resolve only a validated transition for this task and its original launch assignment. */
export function approvedActivityAuthority(task: HostTask, launch: ActivityAuthority) {
  const authority = approved.get(task);
  if (!authority || task.capture !== authority) throw new Error('Missing active Host adoption');
  const { source } = task.config.capture;
  if (
    source.root !== launch.source.root ||
    source.remote !== launch.source.remote ||
    source.revision !== launch.source.revision ||
    authority.source.remote !== source.remote
  )
    throw new Error('Architecture adoption differs from assignment');
  return authority;
}

/** Persist the approved transition before switching the next request, while making recorded replay idempotent. */
function adoptCapture(task: HostTask, capture: Capture, id: string, receipt: string) {
  if (task.capture.source.revision === capture.source.revision) return true;
  const prior = task
    .observations<Adoption>()
    .findLast((e) => e.architectureAdoption)?.architectureAdoption;
  if (prior?.revision !== capture.source.revision || prior.id !== id || prior.receipt !== receipt)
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
  approved.set(task, capture);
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
  if (error instanceof RetainedActivityAuthorityHold) throw error;
  if (required)
    throw new Error(`Architecture prerequisite unavailable: ${diagnostic}`, { cause: error });
  return false;
}

/** Check executable availability in the actual confined environment; full behavioral acceptance remains mandatory. */
export async function validateAvailability(task: HostTask, capture: Capture, signal: AbortSignal) {
  if (!task.worktree) throw Error('Missing admission workspace');
  const source = await withCommandProbes(capture, task.worktree, signal, async (admit) => {
    const probe = availabilityProbe(task, capture, signal, admit);
    await probeActivities(task, capture, signal, probe);
    for (const stage of ['acceptance', 'guide', 'amendment', 'staging', 'production'] as const)
      if (capture.project.checks[stage]) await probe(capture.inspectChecks(stage));
  });
  task.note({
    commandAvailability: {
      source,
      revision: capture.source.revision,
      runtime: task.config.runtime,
      execution: task.taskID,
      receipt: task.journal.stagingReceipt,
      image: task.config.runtime?.image,
    },
  });
}

function availabilityProbe(
  task: HostTask,
  capture: Capture,
  signal: AbortSignal,
  admit: CommandProbe,
) {
  const seen = new Set<string>();
  const probes = availabilityCache(task, capture),
    context = candidateContext(task, capture);
  return async function probe(
    grants: ReturnType<Capture['inspectChecks']>,
    services?: ReturnType<ActivationTools['commands']>,
    position?: { owner: string; activity: string },
  ) {
    const key = JSON.stringify([grants, grants.shell.supervisedChecks && position]);
    if (seen.has(key)) return;
    seen.add(key);
    await verifyProviders(task, grants.shell, signal);
    await runAvailabilityProbe(task, context, grants, probes, signal, admit, services, position);
  };
}

/** Admit only the verification and diagnostic rows that the probe actually checks. */
async function runAvailabilityProbe(
  task: HostTask,
  context: ReturnType<typeof candidateContext>,
  grants: ReturnType<Capture['inspectChecks']>,
  probes: ReturnType<typeof availabilityCache>,
  signal: AbortSignal,
  admit: CommandProbe,
  services?: ReturnType<ActivationTools['commands']>,
  position?: { owner: string; activity: string },
) {
  const probe = probeGrants(grants);
  const runtime = await taskCommands(
    task,
    context,
    probe,
    signal,
    position && { component: position.owner, activity: position.activity },
    position,
  );
  await admit(
    { ...probe, shell: probeShell(probe.shell) },
    {
      ...runtime,
      checks: runtime.checks && { ...runtime.checks, ...probes },
      worktree: context.worktree!,
      services,
    },
  );
}

/** Supervised rows are bound by the deployment, not admitted as availability probes. */
function probeGrants(grants: ReturnType<Capture['inspectChecks']>) {
  const shell = grants.shell;
  const supervised = new Set(shell.supervisedChecks ?? []);
  return {
    ...grants,
    shell: {
      ...shell,
      verification: shell.verification.filter((command) => !supervised.has(command)),
      ...(shell.optionalChecks && {
        optionalChecks: shell.optionalChecks.filter((command) => !supervised.has(command)),
      }),
      supervisedChecks: undefined,
    },
  };
}

/** Keep the probe to the exact rows that describe availability. */
function probeShell(shell: ReturnType<Capture['inspectChecks']>['shell']) {
  const rows = [
    ...shell.verification,
    ...(shell.optionalChecks ?? []),
    ...(shell.diagnostics ?? []),
  ];
  const commands = shell.commands.filter(
    (command) =>
      !command.includes(' ') ||
      rows.some((row) => row === command || row.startsWith(command + ' ')),
  );
  return { ...shell, commands };
}

/** Provider admission is independent of local executable discovery. */
async function verifyProviders(
  task: HostTask,
  shell: ReturnType<Capture['inspectChecks']>['shell'],
  signal: AbortSignal,
) {
  if (
    shell.checkServices ||
    shell.supervisedChecks ||
    shell.commands.some((name) => name.startsWith('arc-stack '))
  )
    await probeDevelopmentCompose(task, signal);
}
function retainProbe(task: HostTask, capture: Capture) {
  return (result: Awaited<ReturnType<typeof import('./check.js').validateCheckExecutable>>) => {
    if (result.log) task.retainArtifact(result.log);
    task.note({
      executableAvailability: {
        ...result,
        revision: capture.source.revision,
        runtime: task.config.runtime,
      },
    });
  };
}
async function probeActivities(
  task: HostTask,
  capture: Capture,
  signal: AbortSignal,
  probe: ReturnType<typeof availabilityProbe>,
) {
  for (const { id: component, activities } of team.list(capture.components)) {
    for (const [activity, mapping] of Object.entries(activities)) {
      if (mapping.executor && !mapping.verification.length) continue;
      const { grants, scripts } = capture.inspectVerification(component, activity);
      const actions = new ActivationTools(
        task,
        { component, activity },
        { readOnly: true },
        signal,
      );
      await probe({ ...grants, scripts }, actions.commands(), { owner: component, activity });
    }
  }
}

/** Reject any authority mutation outside reviewed bytes, including candidate-added native instructions. */
function validateAuthority(task: HostTask, proposal: ArchitectureProposal, next?: Capture) {
  const before = task.config.capture;
  const base = proposal.contribution ? before.source.revision : proposal.baseline;
  const changed = gitChangedPaths(task.worktree!, base, 'HEAD');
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

/** Revalidate the accepted activities and checked owners before changing their authority. */
export function validateRetainedWork(task: HostTask, capture: Capture) {
  validateContributorOwnership(task, capture);
  validateRetainedActivities(task, capture);
  const edits = task.observations<{ owner?: string; editIntent?: { path: string }[] }>();
  for (const event of edits) {
    for (const edit of event.editIntent ?? []) {
      const owner = team.ownerFor(team.list(capture.components), edit.path);
      if (owner.kind !== 'owned' || owner.owner.id !== event.owner)
        throw new Error(`Retained checked owner changed: ${edit.path} (${event.owner})`);
    }
  }
}

/**
 * A restarted Host begins at launch even when completed work used an adopted
 * catalog. Recover that baseline only for replay of the exact approved commit.
 */
function retainedVerificationAuthority(task: HostTask, capture: Capture) {
  const launch = task.config.capture;
  if (
    task.capture !== launch ||
    !task.worktree ||
    capture.source.revision === launch.source.revision
  )
    return task.capture;
  const prior = task
    .observations<Adoption>()
    .findLast((e) => e.architectureAdoption)?.architectureAdoption;
  if (!prior || prior.revision !== capture.source.revision) return launch;
  if (
    appliedArchitecture(task, prior.id) !== prior.revision ||
    approvedArchitecture(task, prior.id).receipt !== prior.receipt
  )
    throw new Error('Retained verification authority differs from the approved checkpoint');
  return new Architecture().capture(launch.source.root, prior.revision);
}

/** Keep prior activity evidence bound to unchanged required checks and a compatible sequence. */
export function validateRetainedActivities(task: HostTask, capture: Capture) {
  const events = task.history();
  const saved = events.findLast((event) => 'plan' in event)?.plan as Plan | undefined;
  if (!saved) return;
  const { completed, cursor } = adoptionPosition(events);
  const authority = retainedVerificationAuthority(task, capture);
  const plan = retainedActivityPlan(task, capture, saved, completed, cursor);
  const pending = plan.milestones.slice(completed).filter((m) => !cursor(m.id));
  for (const [index, milestone] of saved.milestones.entries()) {
    if (milestone.intent === undefined) continue;
    const finished = milestone.steps.slice(0, index < completed ? undefined : cursor(milestone.id));
    for (const { activity } of finished)
      if (
        requiredVerification(authority, milestone.owner, activity) !==
          requiredVerification(capture, milestone.owner, activity) &&
        !(
          milestone.contract &&
          index < completed &&
          prospectiveChecks(authority, capture, milestone.owner, activity, pending)
        )
      )
        throw new RetainedActivityAuthorityHold(
          `Approved verification changes retained evidence for ${milestone.owner}/${activity}`,
          task.evidence.slice(),
        );
  }
  validatePendingActivities(capture, plan.milestones.slice(completed), cursor);
}

/** Pending work must still resolve to an agent or a trusted Host executor. */
function validatePendingActivities(
  capture: Capture,
  pending: Plan['milestones'],
  cursor: (id: string) => number,
) {
  for (const milestone of pending) {
    for (const step of milestone.steps.slice(cursor(milestone.id))) {
      if (step.inapplicable || (step.activity === 'release' && !milestone.intent)) continue;
      const mapping = capture.components[milestone.owner]?.activities[step.activity];
      if (!mapping?.profile && mapping?.executor !== 'host')
        throw new Error(
          `Accepted pending activity is unavailable: ${milestone.owner}/${step.activity}`,
        );
    }
  }
}

/** Prevent optional prerequisite adoption from swallowing an incompatible retained position. */
function retainedActivityPlan(
  task: HostTask,
  capture: Capture,
  plan: Plan,
  completed: number,
  cursor: (id: string) => number,
) {
  try {
    return adoptedActivityPlan(capture, plan, completed, cursor);
  } catch (error) {
    throw new RetainedActivityAuthorityHold((error as Error).message, task.evidence.slice());
  }
}

/** Compare the complete resolved requirements and approved script identities. */
function requiredVerification(capture: Capture, owner: string, activity: string) {
  const entry = capture.components[owner]?.activities[activity];
  if (!entry) return;
  const { grants, scripts } = capture.inspectVerification(owner, activity);
  return JSON.stringify({ executor: entry.executor, grants, scripts });
}

/** Include a successful activity saved immediately before its Workflow cursor advances. */
function adoptionPosition(events: ReturnType<HostTask['history']>) {
  const lastPosition = events.findLastIndex((event) => 'position' in event);
  const saved = events[lastPosition];
  const position = saved && 'position' in saved ? saved.position : undefined;
  const checkpoint = events
    .slice(lastPosition + 1)
    .findLast((event) => 'activation' in event)?.activation;
  return {
    completed: position?.completed ?? 0,
    cursor: (id: string) =>
      checkpoint?.milestone === id && checkpoint.outcome.kind === 'completed'
        ? Math.max(checkpoint.index + 1, position?.activities[id] ?? 0)
        : (position?.activities[id] ?? 0),
  };
}

function availabilityCache(task: HostTask, capture: Capture) {
  return { availableExecutables: new Set<string>(), availability: retainProbe(task, capture) };
}
