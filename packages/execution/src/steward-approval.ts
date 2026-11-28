import { AgentActivityHold, type Agent } from '../../agent/src/index.js';
import { Architecture, prepareArchitectureProposal } from '../../architecture/src/index.js';
import {
  recordArchitectureProposal,
  askArchitectureDecision,
  type ArchitectureRecord,
} from '../../architecture/src/approval.js';
import type { ArchitectureAssignment } from '../../architecture/src/review.js';
import type { Milestone } from '../../direction/src/index.js';
import {
  appliedArchitecture,
  applyArchitecture,
  assertStewardActivation,
  refreshArchitecture,
  stewardSelection,
} from './architecture-edits.js';
import { git } from './git.js';
import type { HostTask } from './index.js';

interface StewardDraft {
  assignment: ArchitectureAssignment;
  acceptance: Milestone['criteria'];
}

/** Gate the steward’s exact protected contribution before any ordinary milestone work. */
export async function approveStewardBatch(
  task: HostTask,
  agent: Agent,
  milestone: Milestone,
  signal: AbortSignal,
) {
  const initial = task.guide?.proposal;
  const assignment = initial?.assignments?.find(({ id }) => id === milestone.id);
  if (!assignment?.protectedPaths.length) return;
  if (assignment.owner !== milestone.owner) throw new Error('The steward assignment owner changed');
  const proposal = await reviewStewardBatch(
    task,
    agent,
    { assignment, acceptance: milestone.criteria },
    signal,
  );
  if (appliedArchitecture(task, proposal.id)) return;
  await applyArchitecture(task, proposal.id, signal);
  await refreshArchitecture(task, initial!.id, signal, false);
}

/** Reuse the recorded proposal across restarts and send revisions to the same accountable owner. */
async function reviewStewardBatch(
  task: HostTask,
  agent: Agent,
  draft: StewardDraft,
  signal: AbortSignal,
) {
  const head = git(task.worktree!, 'rev-parse', 'HEAD');
  let proposal = draftFor(task, draft.assignment.id)?.proposal;
  while (true) {
    signal.throwIfAborted();
    proposal ??= await draftBatch(task, agent, draft, head, signal);
    if (appliedArchitecture(task, proposal.id)) return proposal;
    if (proposal.baseline !== head) throw new Error('The steward approval baseline has changed');
    const { choice, receipt } = await askArchitectureDecision(
      task,
      stewardSelection(draft.assignment.owner),
      proposal,
      signal,
    );
    if (choice.action === 'decline')
      throw new AgentActivityHold(`Protected changes declined for ${draft.assignment.owner}`, [
        receipt.evidence,
      ]);
    if (choice.action === 'approve') return proposal;
    proposal = await draftBatch(task, agent, draft, head, signal, choice.feedback);
  }
}

function draftFor(task: HostTask, assignment: string) {
  return task
    .observations<{ architectureProposal?: ArchitectureRecord }>()
    .findLast(
      ({ architectureProposal }) =>
        architectureProposal?.proposal.contribution?.assignment === assignment,
    )?.architectureProposal;
}

/** Draft from the current committed files with tools bound to the admitted owner’s activity. */
async function draftBatch(
  task: HostTask,
  agent: Agent,
  draft: StewardDraft,
  head: string,
  signal: AbortSignal,
  feedback?: string,
) {
  const { assignment } = draft;
  const selection = stewardSelection(assignment.owner);
  const authority = task.capture;
  if (git(task.worktree!, 'status', '--porcelain'))
    throw new Error('Steward proposal requires a clean committed checkpoint');
  const position = task.observations().length;
  const reply = await task.activate(agent, selection, stewardDraftContext(draft, feedback), signal);
  const events = task.observations<{ nativeStarted?: { activation: string } }>();
  const activation = events.slice(position).findLast(({ nativeStarted }) => nativeStarted)
    ?.nativeStarted?.activation;
  if (!activation || !reply || typeof reply !== 'object')
    throw new Error(`No scoped protected proposal from ${assignment.owner}`);
  return recordDraft(task, assignment, head, authority, activation, reply, feedback);
}

/** Give the steward the approved scope and a response format without exposing write operations. */
function stewardDraftContext({ assignment, acceptance }: StewardDraft, feedback?: string) {
  return {
    readOnly: true,
    milestone: { id: assignment.id, purpose: assignment.purpose },
    acceptance,
    assignment: {
      approvedAssignment: assignment,
      feedback,
      instructions:
        'Draft exact complete UTF-8 contents for every protected path in the assignment. Read the committed files. Do not request edits or implementation. Return JSON only.',
      response: {
        purpose: 'string',
        consequences: ['string'],
        implementation: [],
        changes: [{ path: 'assigned protected path', content: 'complete proposed contents' }],
      },
    },
  };
}

function recordDraft(
  task: HostTask,
  assignment: ArchitectureAssignment,
  head: string,
  authority: HostTask['capture'],
  activation: string,
  reply: object,
  feedback?: string,
) {
  const capture = new Architecture().capture(authority.source.root, head);
  const contribution = {
    assignment: assignment.id,
    execution: task.parent!.taskID,
    owner: assignment.owner,
    authority: authority.source.revision,
    activation,
  };
  const proposal = prepareArchitectureProposal(
    capture,
    reply as Record<string, unknown>,
    feedback,
    {
      authority,
      contribution,
    },
  );
  assertStewardActivation(task, proposal);
  validateScope(proposal, assignment, capture.project.contractRegistry);
  return recordArchitectureProposal(task, proposal).proposal;
}

function validateScope(
  proposal: ReturnType<typeof prepareArchitectureProposal>,
  assignment: ArchitectureAssignment,
  registry: string,
) {
  const paths = proposal.files.filter(({ path }) => path !== registry);
  if (
    paths.length !== assignment.protectedPaths.length ||
    paths.some(({ path }) => !assignment.protectedPaths.includes(path))
  )
    throw new Error(`The exact proposal must cover the protected paths for ${assignment.id}`);
  if (proposal.implementation.length)
    throw new Error('Steward contract approval may not expand the approved implementation scope');
}
