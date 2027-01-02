import { localArchitecture } from '../../execution/src/local-draft.js';
import { unifiedDiff } from '../../foundation/src/index.js';
import type { ArchitectureProposal } from './proposal.js';
import {
  type ArchitectureAssignment,
  architectureReviewLabel,
  readArchitectureDecision,
  type ArchitectureReview,
} from './review.js';
import type { HostTask } from '../../execution/src/index.js';
import type { ActivitySelection } from './activity.js';
import type { ImprovementRecord } from './improvement.js';

export interface ArchitectureRecord {
  proposal: ArchitectureProposal;
  report: string;
}

/** Retain an immutable exact proposal and its review text under the same journal field. */
export function recordArchitectureProposal(
  task: HostTask,
  proposal: ArchitectureProposal,
  optimization?: ImprovementRecord,
) {
  const report = task.store('architecture-proposal.md', architectureQuestion(proposal));
  const record = { proposal, report };
  task.note({
    architectureProposal: record,
    ...(optimization && { architectureOptimization: optimization }),
  });
  return record;
}

export function architectureReviewReference({
  id,
  baseline,
}: ArchitectureProposal): ArchitectureReview {
  return { kind: 'architecture', id, baseline };
}

/** Render the complete immutable batch that a human reviews before any protected application. */
export function architectureQuestion(proposal: ArchitectureProposal) {
  return [
    `Architecture proposal ${proposal.id}`,
    `Baseline: ${proposal.baseline}`,
    proposal.feedback === undefined ? '' : `Feedback: ${proposal.feedback}`,
    `Purpose: ${proposal.purpose}`,
    `Consequences:\n${proposal.consequences.map((text) => `- ${text}`).join('\n')}`,
    `Implementation outcomes:\n${proposal.implementation.map((text) => `- ${text}`).join('\n') || 'None'}`,
    proposal.assignments?.map(assignmentReview).join('\n\n'),
    proposal.requestedDraft && 'Requested steward edit:\n' + unifiedDiff(proposal.requestedDraft),
    ...proposal.files.map(unifiedDiff),
    'Reply approve to delegate this exact batch to the trusted host, or skip to decline.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Include the exact interface commitments in the same review as ownership and paths. */
function assignmentReview({
  id,
  owner,
  purpose,
  protectedPaths,
  implementationPaths,
  dependsOn,
  consumes,
}: ArchitectureAssignment) {
  return (
    `Assignment ${id} · ${owner}\n${purpose}\nPaths: ${[...protectedPaths, ...implementationPaths].join(', ')}\nDepends on: ${dependsOn.join(', ') || 'None'}` +
    (consumes ?? [])
      .map(
        ({ from, contract, inputs, availableBefore, check, checkpoint }) =>
          `\nInterface from ${from} · ${contract}\nAuthoritative inputs: ${inputs.join(', ')}\nAvailable before: ${availableBefore}\nRequired consumer check: ${check.activity}/${check.command} · ${check.expected}${check.service ? `\nCompose service: ${check.service}` : ''}${checkpoint ? `\nRequired detached checkpoint proof: ${JSON.stringify(checkpoint)}` : ''}`,
      )
      .join('')
  );
}

/** Use the same exact review for Architect and steward-owned batches. */
export async function askArchitectureDecision(
  task: HostTask,
  selection: ActivitySelection,
  proposal: ArchitectureProposal,
  signal: AbortSignal,
  legacy = false,
) {
  signal.throwIfAborted();
  const local = localArchitecture(task, proposal, true);
  if (local)
    return {
      choice: { action: 'approve' as const, id: proposal.id, baseline: proposal.baseline },
      receipt: { evidence: local },
    };
  return humanDecision(task, selection, proposal, signal, legacy);
}
/** Preserve the existing gate for scopes without local authority. */
async function humanDecision(
  task: HostTask,
  selection: ActivitySelection,
  proposal: ArchitectureProposal,
  signal: AbortSignal,
  legacy: boolean,
) {
  const review = architectureReviewReference(proposal);
  const prompt = architectureQuestion(proposal);
  const receipt = await task.requestDecision(
    selection,
    architectureGate(proposal),
    legacy ? prompt : architectureReviewLabel,
    signal,
    legacy
      ? undefined
      : {
          review,
          prompt,
          legacyQuestion: prompt,
          accepts: (answer) => acceptsDecision(answer, review),
        },
  );
  const choice = readArchitectureDecision(receipt.answer, review);
  recordDecision(task, choice, receipt.evidence);
  return { choice, receipt };
}

function recordDecision(
  task: HostTask,
  choice: ReturnType<typeof readArchitectureDecision>,
  receipt: string,
) {
  const recorded = task.observations<{ architectureDecision?: { receipt?: string } }>();
  if (!recorded.some(({ architectureDecision }) => architectureDecision?.receipt === receipt))
    task.note({ architectureDecision: { ...choice, receipt } });
}

function acceptsDecision(answer: string, review: ArchitectureReview) {
  try {
    readArchitectureDecision(answer, review);
    return true;
  } catch {
    return false;
  }
}

/** Keep model questions outside the host approval scope, even when their visible text is identical. */
export function architectureGate(proposal: ArchitectureProposal) {
  return `Host architecture approval ${proposal.id} at ${proposal.baseline}`;
}
