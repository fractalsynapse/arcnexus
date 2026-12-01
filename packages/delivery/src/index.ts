import { boundContributor, hostTask, type HostTask } from '../../execution/src/index.js';
import type { Candidate, Verdict } from '../../verification/src/index.js';
import type { TaskObserver, TaskOutcome, TaskSession } from '../../workflow/src/index.js';
import { StagingIntegrationUnavailable } from '../../coordination/src/index.js';
import {
  PublicationHold,
  StagingBaseMoved,
  StagingProviderUnavailable,
} from './staging-integration.js';
import { observePublication, publish, type Publication } from './publication.js';
import {
  GitHubCheckFailure,
  type GuardedMergeResult,
  type ProtectedStagingRequest,
  type StagingCIPolicy,
} from '../../collaboration/src/index.js';
import {
  PublicationCheckFailure,
  retainProviderFailure,
  retainProviderObservation,
  retainStagingChange,
} from './check-failure.js';
import {
  acceptedIdentity,
  currentAcceptance,
  validateRetainedAcceptance,
  type PublicationHistory,
} from './acceptance.js';
import { ProtectedChecks } from './protected-checks.js';

export { gitDeliveryPlugin, type GitPublicationJournal } from './git-delivery.js';
export { publish, type Publication } from './publication.js';
export { StagingBaseMoved } from './staging-integration.js';
export type { GuardedMergeResult } from '../../collaboration/src/index.js';
export { PublicationCheckFailure } from './check-failure.js';

export type HostedStagingPublisher = (
  input: Omit<ProtectedStagingRequest, 'receipt' | 'worker'>,
  signal: AbortSignal,
) => Promise<GuardedMergeResult>;

/** Integrate only the exact candidate accepted by Verification and the provider's gates. */
export async function integrate(
  session: TaskSession,
  candidate: Candidate,
  verdict: Extract<Verdict, { kind: 'accepted' }>,
  signal: AbortSignal,
  publisher?: HostedStagingPublisher,
): Promise<TaskOutcome> {
  signal.throwIfAborted();
  if (candidate.digest !== verdict.candidate)
    throw new Error('Delivery requires an accepting verdict for this candidate');
  const task = hostTask(session);
  const verification = acceptedIdentity(task, candidate, verdict);
  const imported = boundContributor(task);
  const { branch, issue, head } = task.commit(candidate);
  const publication = {
    target: task.config.base,
    ...(imported && { contributor: { pr: imported.pr, issue: imported.issue } }),
    branch,
    issue,
    head,
    candidate: candidate.digest,
    verification,
    parent: task.config.capture.source.revision,
  };
  task.note({ publication });
  return deliver(task, publication, signal, publisher);
}

/** Retry the retained publication through normal admission without reactivating stewards. */
export async function resume(
  session: TaskSession,
  signal: AbortSignal,
  progress: TaskObserver['progress'],
  publisher?: HostedStagingPublisher,
): Promise<TaskOutcome | undefined> {
  const task = hostTask(session);
  const retained = task.retainedPublication();
  const stale = task.config.fresh
    ? undefined
    : {
        kind: 'invalid' as const,
        reason: `Task admission requires the current verified ${task.config.base} head`,
        evidence: [],
      };
  if (!retained) return stale;
  const publication = recover(task, retained);
  if (!publication) return undefined;
  try {
    if (await refreshUnmerged(task, publication, signal)) return stale;
  } catch (error) {
    return publicationFailure(task, signal, retainProviderFailure(task, publication, error));
  }
  progress({
    phase: 'delivery',
    message: `Reconciling retained GitHub publication ${publication.branch}`,
  });
  return deliver(task, publication, signal, publisher);
}

/** Observe PR and branch facts before continuing publication or returning to engineering. */
async function refreshUnmerged(task: HostTask, publication: Publication, signal: AbortSignal) {
  const provider = task.provider(signal);
  const pull = await observePublication(publication, provider);
  task.note({ publicationObserved: { branch: publication.branch, pull: pull ?? null } });
  if (pull && pull.target !== publication.target)
    throw new Error(`GitHub publication target changed: ${pull.url}`);
  const history = task.observations<{ confirmed?: string; checkpoint?: { head: string } }>();
  const confirmed = history.findLast((event) => event.confirmed)?.confirmed;
  const checkpoint = history.findLast((event) => event.checkpoint)?.checkpoint?.head;
  const known = [publication.head, confirmed, checkpoint];
  if (pull && !known.includes(pull.head))
    throw new Error(`GitHub publication does not match the retained candidate: ${pull.url}`);
  if (pull && pull.state !== 'open') return false;
  const remote = await provider.remoteHead(publication.branch);
  task.note({ publicationObserved: { branch: publication.branch, head: remote ?? null } });
  if ((pull || remote) && !known.includes(remote))
    throw new Error(`Remote publication branch changed: ${publication.branch}`);
  if (pull && remote !== pull.head)
    throw new Error(`GitHub PR and issue branch conflict: ${pull.url}`);
  const needsAssembly =
    Boolean(remote && remote !== publication.head) ||
    !currentAcceptance(task, publication.candidate, publication.verification);
  if (!needsAssembly || !task.journal.parallelPublication) return needsAssembly;
  return canPrepare(task, publication, pull?.head);
}

/** Keep a possibly in-flight merge bound to its exact PR before engineering can continue. */
async function canPrepare(task: HostTask, publication: Publication, observedHead?: string) {
  const unresolved = await task.journal.withStagingIntegration(async ({ pending }) => pending);
  if (unresolved && observedHead !== publication.head)
    throw new PublicationHold(
      `Reconcile the unresolved staging merge before changing its publication: ${publication.branch}`,
    );
  return !unresolved;
}

/** Recover the journaled publication without substituting current acceptance for its history. */
function recover(
  task: HostTask,
  retained: NonNullable<ReturnType<HostTask['retainedPublication']>>,
): Publication | undefined {
  const events = retained.events as PublicationHistory[];
  const publication = events.findLast((event) => event.publication)?.publication;
  if (!publication) return undefined;
  if (
    publication.target !== task.config.base ||
    !/^\d+$/.test(publication.issue) ||
    !matchesSource(task, publication) ||
    ![publication.head, publication.parent, publication.candidate].every((id) =>
      /^[a-f0-9]{40}$/.test(id),
    )
  )
    throw new Error('The retained publication has no matching accepted candidate');
  validateRetainedAcceptance(publication, events);
  return publication;
}

/** Require the original imported PR binding or the normal generated issue branch. */
function matchesSource(task: HostTask, publication: Publication) {
  const imported = boundContributor(task);
  if (!imported)
    return !publication.contributor && publication.branch === `${publication.issue}-task`;
  return (
    publication.branch === imported.branch &&
    publication.contributor?.pr === imported.pr &&
    publication.contributor.issue === imported.issue &&
    imported.issue.endsWith('/issues/' + publication.issue)
  );
}

/** Retain provider facts and the verified staging result for this attempt. */
async function deliver(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
  publisher?: HostedStagingPublisher,
): Promise<TaskOutcome> {
  const { head, target } = publication;
  try {
    if (publication.contributor && (!publisher || !task.journal.parallelPublication))
      throw new PublicationHold('Contributor publication requires the protected staging publisher');
    const checks =
      publisher && task.journal.parallelPublication
        ? await ProtectedChecks.prepare(task, publication, signal)
        : undefined;
    const { pr, commit } = await checkedPublication(
      task,
      publication,
      signal,
      publisher,
      checks?.external,
    );
    await checks?.verify(pr, commit);
    task.store('staging-merge.json', JSON.stringify({ pr, head, commit, target }));
    return { kind: 'merged', commit, evidence: [pr, ...task.evidence] };
  } catch (error) {
    return publicationFailure(task, signal, error);
  }
}

function publicationFailure(task: HostTask, signal: AbortSignal, error: unknown): TaskOutcome {
  signal.throwIfAborted();
  if (error instanceof StagingIntegrationUnavailable || error instanceof StagingProviderUnavailable)
    return { kind: 'blocked', resume: 'staging', reason: error.message, evidence: task.evidence };
  if (error instanceof PublicationHold)
    return { kind: 'blocked', reason: error.message, evidence: task.evidence };
  throw error;
}

/** Retain complete hosted failure evidence before returning it to the ordinary task loop. */
function checkedPublication(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
  publisher?: HostedStagingPublisher,
  externalCI?: StagingCIPolicy,
) {
  return publish(publication, {
    provider: task.provider(signal),
    worktree: task.capture.source.root,
    goal: task.goal,
    title: task.trackingTitle,
    validateLocal: () =>
      task.validatePublication(
        publication.branch,
        publication.head,
        publication.parent,
        publication.candidate,
      ),
    record: (event) => task.note(event),
    externalCI,
    protectedMerge: bindPublisher(task, publication, signal, publisher),
    withLease: task.journal.parallelPublication
      ? (integrate) => task.journal.withStagingIntegration(integrate, signal)
      : undefined,
  }).catch((error: unknown) => {
    throw recordedFailure(task, publication, error);
  });
}

/** Forward only the journaled identities of this exact protected attempt. */
function bindPublisher(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
  publisher?: HostedStagingPublisher,
) {
  if (!publisher) return;
  const { branch, target, head, parent, candidate } = publication;
  const { remote } = task.config.capture.source;
  const { run } = task.journal;
  return (pr: string) =>
    publisher({ remote, branch, target, head, parent, candidate, run, pr }, signal);
}

/** Preserve provider diagnostics without turning them into an engineering verdict. */
function recordedFailure(task: HostTask, publication: Publication, error: unknown) {
  if (error instanceof StagingBaseMoved) return retainStagingChange(task, publication, error);
  if (!(error instanceof GitHubCheckFailure))
    return retainProviderFailure(task, publication, error);
  const evidence = [task.store('publication-check-failure.log', error.log)];
  if (error.observation) evidence.push(retainProviderObservation(task, error.observation));
  task.note({
    publicationCheckFailure: {
      candidate: publication.candidate,
      head: error.head,
      pr: error.pr,
      check: error.check,
      diagnostic: error.message,
      evidence,
    },
  });
  return new PublicationCheckFailure(
    error.message,
    publication.candidate,
    evidence,
    `${publication.candidate}:${error.identity}`,
  );
}
