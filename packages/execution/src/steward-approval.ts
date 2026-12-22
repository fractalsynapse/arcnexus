import { AgentActivityHold, type Agent } from '../../agent/src/index.js';
import {
  Architecture,
  prepareArchitectureProposal,
  stewardSelection,
} from '../../architecture/src/index.js';
import {
  recordArchitectureProposal,
  askArchitectureDecision,
  type ArchitectureRecord,
} from '../../architecture/src/approval.js';
import type {
  ArchitectureAssignment,
  ArchitectureProposalDetail,
} from '../../architecture/src/review.js';
import type { Milestone } from '../../direction/src/index.js';
import {
  appliedArchitecture,
  applyArchitecture,
  assertStewardActivation,
  refreshArchitecture,
} from './architecture-edits.js';
import { stewardAssignment } from './guided-work.js';
import { git } from './git.js';
import type { HostTask } from './index.js';

interface StewardDraft {
  assignment: ArchitectureAssignment;
  acceptance: Milestone['criteria'];
  requested?: ArchitectureProposalDetail['requestedDraft'];
}

/** Gate the steward’s exact protected contribution before any ordinary milestone work. */
export async function approveStewardBatch(
  task: HostTask,
  agent: Agent,
  milestone: Milestone,
  signal: AbortSignal,
) {
  const initial = task.guide?.proposal;
  const assignment = stewardAssignment(task, milestone.id);
  if (milestone.contract && !assignment?.protectedPaths.includes(milestone.contract))
    throw new Error('Unbound contract review');
  if (!assignment?.protectedPaths.length) return;
  if (assignment.owner !== milestone.owner) throw new Error('The steward assignment owner changed');
  const requested = initial?.assignments?.some((m) => m.id === milestone.id)
    ? initial.requestedDraft
    : undefined;
  const proposal = await reviewStewardBatch(
    task,
    agent,
    { assignment, acceptance: milestone.criteria, requested },
    signal,
  );
  if (initial) {
    if (appliedArchitecture(task, proposal.id)) return;
    await applyArchitecture(task, proposal.id, signal);
    await refreshArchitecture(task, initial.id, signal, false);
  } else {
    await refreshArchitecture(task, proposal.id, signal);
  }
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
      stewardSelection(draft.assignment.owner, task.capture),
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
  const selection = stewardSelection(assignment.owner, task.capture);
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
  const proposal = stewardReply(draft, reply, feedback);
  return recordDraft(task, draft, head, authority, activation, proposal, feedback);
}

/** Give the steward the approved scope and a response format without exposing write operations. */
function stewardDraftContext(
  { assignment, acceptance, requested }: StewardDraft,
  feedback?: string,
) {
  return {
    readOnly: true,
    protectedDraft: true,
    milestone: { id: assignment.id, purpose: assignment.purpose },
    acceptance,
    assignment: {
      approvedAssignment: assignment,
      feedback,
      requestedDraft: requested && { path: requested.path, content: requested.content },
      instructions: draftInstructions(requested, feedback),
      response:
        requested && !feedback
          ? { kind: 'confirm-draft' }
          : {
              purpose: 'string',
              consequences: ['string'],
              implementation: [],
              changes: [{ path: 'assigned protected path', content: 'complete proposed contents' }],
            },
    },
  };
}

function draftInstructions(requested: StewardDraft['requested'], feedback?: string) {
  if (requested && !feedback)
    return 'Read the committed file and assess the exact supplied Markdown against your ownership and standards. Return {"kind":"confirm-draft"} to explicitly confirm its complete contents, or ask a question if a concern needs resolution. Return JSON only.';
  return 'Draft exact complete UTF-8 contents for every protected path in the assignment. Read the committed files. Do not request edits or implementation. Return JSON only.';
}

/** Turn an owning steward's explicit confirmation into the exact requested bytes. */
function stewardReply({ assignment, requested }: StewardDraft, reply: object, feedback?: string) {
  if (!requested || feedback) return reply;
  if (!('kind' in reply) || reply.kind !== 'confirm-draft' || Object.keys(reply).length !== 1)
    throw new Error(`The owning steward did not confirm the requested draft for ${assignment.id}`);
  return {
    purpose: assignment.purpose,
    consequences: [],
    implementation: [],
    changes: [{ path: requested.path, content: requested.content }],
  };
}

function recordDraft(
  task: HostTask,
  { assignment, requested }: StewardDraft,
  head: string,
  authority: HostTask['capture'],
  activation: string,
  reply: object,
  feedback?: string,
) {
  const capture = new Architecture().capture(authority.source.root, head);
  const contribution = {
    assignment: assignment.id,
    execution: (task.parent ?? task).taskID,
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
  assertStewardActivation(task, proposal, authority);
  validateScope(proposal, assignment, capture.project.contractRegistry, requested);
  return recordArchitectureProposal(task, proposal).proposal;
}

function validateScope(
  proposal: ReturnType<typeof prepareArchitectureProposal>,
  assignment: ArchitectureAssignment,
  registry: string,
  requested?: StewardDraft['requested'],
) {
  const paths = proposal.files.filter(({ path }) => path !== registry);
  if (
    paths.length !== assignment.protectedPaths.length ||
    paths.some(({ path }) => !assignment.protectedPaths.includes(path))
  )
    throw new Error(`The exact proposal must cover the protected paths for ${assignment.id}`);
  if (requested && paths.find(({ path }) => path === requested.path)?.before !== requested.before)
    throw new Error('The linked Markdown changed after the assignment was approved');
  if (proposal.implementation.length)
    throw new Error('Steward contract approval may not expand the approved implementation scope');
}
