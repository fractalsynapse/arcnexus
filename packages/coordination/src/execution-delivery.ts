import {
  candidateEdited,
  executionObservations,
  recordedPullReference,
  recordedStewardEdits,
  type CandidateEdits,
  type ExecutionPhase,
  type StewardEdits,
} from './execution-resources.js';
import type { JournalEvent } from './journal-types.js';

type Publication = { branch: string; target: string; head: string; issue: string };
type Pull = { url: string; state?: string };
type PullObservation = Pull & { head: string; target: string };
type ProviderVerification = {
  pr?: string;
  head?: string;
  pull?: PullObservation;
  confirmedPull?: PullObservation;
};
type Evidence = CandidateEdits &
  StewardEdits & {
    issue?: string;
    publication?: Publication;
    publicationObserved?: { branch: string; pull?: PullObservation | null };
    publicationVerificationPending?: ProviderVerification;
    publicationVerification?: ProviderVerification;
    publicationCheckFailure?: { pr?: string; head?: string };
    publicationHold?: unknown;
    verification?: unknown;
  };
type DeliveryFacts = { issue?: string; publication?: Publication; pull?: Pull };

/** Resolve recorded file changes and links for the selected run's own staging candidate. */
export function executionDelivery(
  events: readonly JournalEvent[],
  execution: string,
  phase: ExecutionPhase,
  outcome: unknown,
) {
  const changed = new Set<string>();
  let facts: DeliveryFacts = {};
  for (const { record } of executionObservations<Evidence>(events, execution, phase)) {
    facts = deliveryFacts(record, facts);
    addChangedPaths(changed, record);
  }
  return {
    changedPaths: [...changed],
    issue: typeof facts.issue === 'string' ? facts.issue : undefined,
    pull: mergedPull(outcome) ?? facts.pull,
  };
}

function deliveryFacts(record: Evidence, prior: DeliveryFacts): DeliveryFacts {
  const retained = record.verification || candidateEdited(record) ? {} : prior;
  const publication = record.publication ?? retained.publication;
  const previous = retained.publication;
  const sameCandidate =
    publication &&
    previous &&
    publication.head === previous.head &&
    publication.branch === previous.branch &&
    publication.target === previous.target;
  return {
    issue: record.publication?.issue ?? record.issue ?? prior.issue,
    publication,
    pull:
      publication && observedPull(record, publication, sameCandidate ? retained.pull : undefined),
  };
}

function addChangedPaths(changed: Set<string>, record: Evidence) {
  const { editReceipt, architectureWrite, plannerEdits } = record;
  for (const edit of [
    editReceipt,
    architectureWrite,
    ...(plannerEdits?.edits ?? []),
    ...recordedStewardEdits(record),
  ]) {
    if (edit?.path) changed.add(edit.path);
  }
}

function observedPull(record: Evidence, publication: Publication, prior?: Pull): Pull | undefined {
  if (record.publicationHold) return;
  const verification = record.publicationVerification ?? record.publicationVerificationPending;
  const verified = verification?.confirmedPull ?? verification?.pull;
  const raw = record.publicationObserved;
  if (verified) return linkedPull(verified, publication);
  if (raw?.branch === publication.branch && raw.pull) return linkedPull(raw.pull, publication);
  const failure = record.publicationCheckFailure;
  if (failure?.pr && failure.head === publication.head)
    return prior?.url === failure.pr ? prior : { url: failure.pr };
  return prior;
}

function linkedPull(
  { url, state, head, target }: PullObservation,
  publication: Publication,
): Pull | undefined {
  if (head === publication.head && target === publication.target) return { url, state };
}

function mergedPull(outcome: unknown): Pull | undefined {
  if (
    !outcome ||
    typeof outcome !== 'object' ||
    !('kind' in outcome) ||
    outcome.kind !== 'merged' ||
    !('evidence' in outcome) ||
    !Array.isArray(outcome.evidence)
  )
    return;
  const url = recordedPullReference(outcome.evidence);
  if (url) return { url, state: 'merged' };
}
