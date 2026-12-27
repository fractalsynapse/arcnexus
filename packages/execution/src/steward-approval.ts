import { runnerAvailability } from './runner-availability.js';
import { Clarifications } from './clarifications.js';
export { verificationPrerequisite } from './verification-prerequisite.js';
import { textDigest } from '../../foundation/src/index.js';
import { AgentActivityHold, InvalidAgentResponse, type Agent } from '../../agent/src/index.js';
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
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { stagedReview, stewardAssignment } from './guided-work.js';
import { git, gitSource } from './git.js';
import type { HostTask } from './index.js';

interface StewardDraft {
  assignment: ArchitectureAssignment;
  acceptance: Milestone['criteria'];
  catalogPaths?: readonly string[];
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
  if (stagedReview(task, milestone.id))
    await new Clarifications(task, task.capture.project.director, signal).resumeQuestion();
  const requested = initial?.assignments?.some((m) => m.id === milestone.id)
    ? initial.requestedDraft
    : undefined;
  const { criteria: acceptance, catalogPaths } = milestone;
  const draft = { assignment, acceptance, requested, catalogPaths };
  const proposal = await reviewStewardBatch(task, agent, draft, signal);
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
): Promise<ArchitectureRecord['proposal']> {
  let correction = feedback;
  while (true) {
    signal.throwIfAborted();
    try {
      return await draftAttempt(task, agent, draft, head, signal, correction);
    } catch (error) {
      if (!draft.catalogPaths || !(error instanceof InvalidAgentResponse)) throw error;
      correction = [feedback, 'The Host refused the previous draft: ' + error.message]
        .filter(Boolean)
        .join('\n');
    }
  }
}

async function draftAttempt(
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
  if (
    git(task.worktree!, 'rev-parse', 'HEAD') !== head ||
    git(task.worktree!, 'status', '--porcelain')
  )
    throw new Error('Steward proposal requires a clean committed checkpoint');
  const position = task.observations().length;
  const input = stewardDraftContext(task, head, draft, feedback);
  const reply = await task.activate(agent, selection, input, signal);
  const events = task.observations<{ nativeStarted?: { activation: string } }>();
  const activation = events.slice(position).findLast(({ nativeStarted }) => nativeStarted)
    ?.nativeStarted?.activation;
  if (!activation || !reply || typeof reply !== 'object')
    throw new Error(`No scoped protected proposal from ${assignment.owner}`);
  if (draft.catalogPaths) requireTransforms(reply, draft.catalogPaths);
  const proposal = stewardReply(draft, reply, feedback);
  return recordDraft(task, draft, head, authority, activation, proposal, feedback);
}

function requireTransforms(reply: object, paths: readonly string[]) {
  const changes = 'changes' in reply ? reply.changes : undefined;
  if (
    !Array.isArray(changes) ||
    changes.length !== paths.length ||
    !paths.every((path) =>
      changes.some(
        (entry: unknown) =>
          entry &&
          typeof entry === 'object' &&
          'path' in entry &&
          entry.path === path &&
          'transform' in entry &&
          entry.transform !== undefined &&
          !('content' in entry),
      ),
    )
  )
    throw new InvalidAgentResponse(
      'Supply one transform per assigned catalog path without content',
    );
}

/** Give the steward the approved scope and a response format without exposing write operations. */
function stewardDraftContext(
  task: HostTask,
  head: string,
  { assignment, acceptance, requested, catalogPaths }: StewardDraft,
  feedback?: string,
) {
  return {
    readOnly: true,
    protectedDraft: true,
    milestone: { id: assignment.id, purpose: assignment.purpose },
    acceptance,
    assignment: {
      approvedAssignment: assignment,
      runnerAvailability: runnerAvailability(task, assignment),
      feedback,
      requestedDraft: requested && { path: requested.path, content: requested.content },
      instructions: catalogPaths
        ? 'Read the committed files. Return JSON only with the supplied path and expected digest for each file. Use transform.replace for precise changes. Each before must occur exactly once in the original file. Include distinguishing context and preserve it in after. Use separate non-overlapping replacements for repeated sections. The Host constructs complete files for review.'
        : draftInstructions(requested, feedback),
      response: draftResponse(task.worktree!, head, catalogPaths, !!requested && !feedback),
    },
  };
}

function draftResponse(
  workspace: string,
  head: string,
  catalogPaths: readonly string[] | undefined,
  confirm: boolean,
) {
  return confirm
    ? { kind: 'confirm-draft' }
    : {
        purpose: 'string',
        consequences: ['string'],
        implementation: [],
        changes: catalogPaths?.map((path) => ({
          path,
          expected: textDigest(gitSource(workspace, head, path)),
          transform: {
            replace: [{ before: 'unique exact original excerpt', after: 'replacement excerpt' }],
          },
        })) ?? [{ path: 'assigned protected path', content: 'complete proposed contents' }],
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
    { authority, contribution },
  );
  assertStewardActivation(task, proposal, authority);
  validateScope(proposal, assignment, capture.project.contractRegistry, requested);
  validatePrerequisite(task, proposal);
  return recordArchitectureProposal(task, proposal).proposal;
}

/** Only an exact binding-only diff can proceed to the independent decision. */
function validatePrerequisite(task: HostTask, proposal: ArchitectureRecord['proposal']) {
  const review = stagedReview(task, proposal.contribution!.assignment);
  if (review) {
    const [file] = proposal.files;
    if (
      proposal.files.length !== 1 ||
      !file?.content ||
      !isDeepStrictEqual(parse(file.content), review.expected)
    )
      throw new InvalidAgentResponse(
        'Change only the specified existing checks to supervised execution, retaining every other declaration.',
      );
  }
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
