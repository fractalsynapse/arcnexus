export { integrateContribution, hostContribution } from './contribution.js';
import { DeliveryRecords, gitDraft, verifiedReview } from './collaboration-records.js';
import type { Context } from 'cordis';
import {
  releaseReviewUpdates,
  verifyIsolation,
  boundContributor,
  hostTask,
  type HostTask,
  publishTaskProgress,
  taskRepository,
  taskReview,
  taskCollaborationScope,
  taskRecords,
} from '../../execution/src/index.js';
import type { Candidate, Verdict } from '../../verification/src/index.js';
import type { TaskObserver, TaskOutcome, TaskSession } from '../../workflow/src/index.js';
import { StagingIntegrationUnavailable } from '../../coordination/src/index.js';
import {
  PublicationHold,
  StagingBaseMoved,
  StagingProviderUnavailable,
} from './staging-integration.js';
import { observePublication, prepareReview, type Publication } from './publication.js';
import {
  GitHubCheckFailure,
  type CollaborationServices,
  githubChecksProvider,
  bareRepositoryPath,
  nativeChecksProvider,
  type GitPublicationResult,
  type RepositoryMergeDispatch,
  type ReviewClosureState,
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
  requireCouncil,
  type PublicationHistory,
} from './acceptance.js';
import { ProtectedChecks } from './protected-checks.js';
import { StagingCheckFailure } from './landed-failure.js';
import { repreparePolicyHold } from './staging-recovery.js';
import { correctiveReview, retainedCorrection, stagedCorrection } from './staging-correction.js';

export {
  gitDeliveryPlugin,
  gitDeliveryWithMerge,
  type GitPublicationJournal,
} from './git-delivery.js';
export { prepareReview, type Publication } from './publication.js';
export { StagingBaseMoved } from './staging-integration.js';
export { PublicationCheckFailure } from './check-failure.js';
export {
  StagingCheckFailure,
  type FailedStagingCheck,
  type StagingFailureLanding,
} from './landed-failure.js';

export type HostedStagingPublisher = (
  input: Omit<RepositoryMergeDispatch, 'receipt' | 'worker'>,
  signal: AbortSignal,
) => Promise<GitPublicationResult>;

export interface HostedGitDelivery {
  git: Context['gitDelivery'];
  dispatch: HostedStagingPublisher;
  review?: CollaborationServices['reviewProvider'];
  checks?: CollaborationServices['checksProvider'];
}

/** Integrate only the exact candidate accepted by Verification and the provider's gates. */
export async function integrate(
  session: TaskSession,
  candidate: Candidate,
  verdict: Extract<Verdict, { kind: 'accepted' }>,
  signal: AbortSignal,
  publisher?: HostedGitDelivery,
): Promise<TaskOutcome> {
  signal.throwIfAborted();
  if (candidate.digest !== verdict.candidate)
    throw new Error('Delivery requires an accepting verdict for this candidate');
  const task = hostTask(session);
  try {
    const publication = preparePublication(task, candidate, verdict);
    task.note({ publication });
    await releaseReviewUpdates(task, publication.head, signal).catch((error: unknown) => {
      throw new PublicationHold(error instanceof Error ? error.message : String(error));
    });
    return await deliver(task, publication, signal, publisher);
  } catch (error) {
    return publicationFailure(task, signal, error);
  }
}

/** Bind a fresh accepted candidate to its engineering base before preparing provider effects. */
function preparePublication(
  task: HostTask,
  candidate: Candidate,
  verdict: Extract<Verdict, { kind: 'accepted' }>,
) {
  const verification = acceptedIdentity(task, candidate, verdict);
  const imported = boundContributor(task);
  const correction = stagedCorrection(task);
  const { branch, issue, head } = task.commit(candidate);
  return {
    target: task.config.base,
    ...(imported && { contributor: { pr: imported.pr, issue: imported.issue } }),
    branch,
    issue,
    head,
    candidate: candidate.digest,
    verification,
    parent: task.config.capture.source.revision,
    ...correction,
  };
}

/** Retry the retained publication through normal admission without reactivating stewards. */
export async function resume(
  session: TaskSession,
  signal: AbortSignal,
  progress: TaskObserver['progress'],
  publisher?: HostedGitDelivery,
): Promise<TaskOutcome | undefined> {
  const task = hostTask(session);
  const prior = recover(task);
  if (!prior) return prior === null && !task.config.fresh ? staleAdmission(task) : undefined;
  const { publication, events, verdict } = prior;
  if (!publisher || !task.journal.parallelPublication) return unavailable(task, signal);
  try {
    if (await repreparePolicyHold(task, publication, signal)) return;
    const recovered = await recoverGit(task, publication, signal, publisher);
    if (recovered === 'correction') return;
    if (recovered) return recovered;
    if (await refreshUnmerged(task, publication, signal, publisher))
      return task.config.fresh ? undefined : staleAdmission(task);
    // Only observation and reconciliation may rely on a pre-council verdict.
    requireCouncil(events, verdict, task.capture.project.council);
  } catch (error) {
    if (error instanceof StagingCheckFailure) throw error;
    return publicationFailure(task, signal, retainProviderFailure(task, publication, error));
  }
  progress({
    phase: 'delivery',
    message: `Reconciling retained staging publication ${publication.branch}`,
  });
  return deliver(task, publication, signal, publisher);
}

function staleAdmission(task: HostTask): TaskOutcome {
  return {
    kind: 'invalid',
    reason: `Task admission requires the current verified ${task.config.base} head`,
    evidence: [],
  };
}

/** Observe PR and branch facts before continuing publication or returning to engineering. */
async function refreshUnmerged(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
  publisher: HostedGitDelivery,
) {
  const provider = taskRepository(task, signal);
  const { pull, replace } = await observeRetainedReview(task, publication, signal, publisher);
  if (replace) return false;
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

/** Keep the already-linked closed review while preparing its authorized replacement. */
async function observeRetainedReview(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
  publisher: HostedGitDelivery,
) {
  const replacement = correctiveReview(task, publication)?.url;
  const pull = await observePublication(
    publication,
    publicationReview(task, signal, publisher),
    replacement,
  );
  task.note({ publicationObserved: { branch: publication.branch, pull: pull ?? null } });
  const replace =
    !publication.contributor &&
    pull &&
    pull.state !== 'open' &&
    pull.url === publication.correctionReview &&
    !replacement;
  return { pull, replace };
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
function recover(task: HostTask) {
  const retained = task.retainedPublication();
  if (!retained) return null;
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
  return { publication, events, verdict: validateRetainedAcceptance(publication, events) };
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
  publisher?: HostedGitDelivery,
): Promise<TaskOutcome> {
  if (!publisher || !task.journal.parallelPublication) return unavailable(task, signal);
  try {
    const checks = await stagingChecks(task, publication, signal, publisher);
    const pr = await checkedReview(task, publication, signal, checks.external, publisher);
    signal.throwIfAborted();
    if (task.config.localExploration) verifyIsolation(task);
    task.note({ gitReview: { head: publication.head, parent: publication.parent, pr } });
    const commit = await publisher.git.land(
      task.journal,
      task.capture.source.root,
      gitDraft(task, publication, true),
      signal,
      { ...checks.proof(pr), sourceBranch: publication.branch },
      (intent, active) =>
        publisher.dispatch({ publication: intent, run: task.journal.run, review: pr }, active),
    );
    return await finishGitPublication(task, publication, checks, pr, commit, signal, publisher);
  } catch (error) {
    return publicationFailure(task, signal, recordedFailure(task, publication, error));
  }
}

function unavailable(task: HostTask, signal: AbortSignal) {
  return publicationFailure(
    task,
    signal,
    new StagingProviderUnavailable(
      'Configure the authoritative fenced Git publisher before retrying staging delivery',
    ),
  );
}

/** Reconcile exact Git evidence independently of the current collaboration record state. */
async function recoverGit(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
  publisher: HostedGitDelivery,
) {
  const retained = task.observations<{
    gitReview?: { head: string; parent: string; pr: string };
  }>();
  const review = retained.findLast(
    ({ gitReview }) =>
      gitReview?.head === publication.head && gitReview.parent === publication.parent,
  )?.gitReview;
  if (!review) return;
  const checks = await stagingChecks(task, publication, signal, publisher);
  const commit = await publisher.git.reconcile(
    task.journal,
    task.capture.source.root,
    gitDraft(task, publication),
    signal,
    { ...checks.proof(review.pr), sourceBranch: publication.branch },
  );
  if (!commit) return;
  if (retainedCorrection(task)?.commit === commit) return 'correction' as const;
  return finishGitPublication(task, publication, checks, review.pr, commit, signal, publisher);
}

function stagingChecks(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
  publisher: HostedGitDelivery,
) {
  return ProtectedChecks.prepare(
    task,
    publication,
    signal,
    publicationChecks(task, signal, publisher),
  );
}

async function finishGitPublication(
  task: HostTask,
  publication: Publication,
  checks: ProtectedChecks,
  pr: string,
  commit: string,
  signal: AbortSignal,
  publisher: HostedGitDelivery,
): Promise<TaskOutcome> {
  await checks.verify(pr, commit);
  const workRecorded = await publishTaskProgress(task, signal, undefined, publication.issue);
  await recordVerifiedReview(task, publication, pr, commit, signal, publisher);
  if (!workRecorded) {
    signal.throwIfAborted();
    throw new StagingProviderUnavailable(
      'Staging is verified. Retry recording the pending issue progress.',
    );
  }
  task.store(
    'staging-merge.json',
    JSON.stringify({ pr, head: publication.head, commit, target: publication.target }),
  );
  return {
    kind: 'merged',
    commit,
    evidence: [...(pr.startsWith('https:') ? [pr] : []), ...task.evidence],
  };
}

/** Preserve the Git verification and retry collaboration bookkeeping independently. */
async function recordVerifiedReview(
  task: HostTask,
  publication: Publication,
  pr: string,
  commit: string,
  signal: AbortSignal,
  publisher: HostedGitDelivery,
) {
  try {
    const provider = publicationReview(task, signal, publisher);
    const records = new DeliveryRecords(task, publication);
    await records.flushReviewUpdates(pr, provider.workComment?.bind(provider));
    const record = records.delivered(commit);
    const journal = taskRecords(task);
    if (journal.isWritten(record)) return;
    const review = await provider.documentPublication(
      verifiedReview(task, publication, pr, commit, record),
      reviewClosure(task, pr, commit),
    );
    journal.written(record);
    task.note({ gitReviewDocumented: { review, commit } });
  } catch (cause) {
    signal.throwIfAborted();
    throw new StagingProviderUnavailable(
      'Staging is verified. Retry recording the pending updates on the review.',
      { cause },
    );
  }
}

/** Retain the close attribution independently of the already verified Git effect. */
function reviewClosure(task: HostTask, url: string, landing: string) {
  let state = task
    .observations<{
      reviewClosure?: { url: string; landing: string; state: ReviewClosureState };
    }>()
    .findLast(
      (event) => event.reviewClosure?.url === url && event.reviewClosure.landing === landing,
    )?.reviewClosure?.state;
  return {
    state: () => state,
    record(next: ReviewClosureState) {
      if (next === state) return;
      task.note({ reviewClosure: { url, landing, state: next } });
      state = next;
    },
  };
}

function publicationFailure(task: HostTask, signal: AbortSignal, error: unknown): TaskOutcome {
  signal.throwIfAborted();
  if (error instanceof StagingIntegrationUnavailable || error instanceof StagingProviderUnavailable)
    return { kind: 'blocked', resume: 'staging', reason: error.message, evidence: task.evidence };
  if (error instanceof PublicationHold)
    return { kind: 'blocked', reason: error.message, evidence: task.evidence };
  throw error;
}

/** Prepare the collaboration record and applicable checks before opening the Git fence. */
function checkedReview(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
  externalCI: StagingCIPolicy,
  publisher: HostedGitDelivery,
) {
  const { branch, head, parent, candidate } = publication;
  const records = new DeliveryRecords(task, publication);
  const review = publicationReview(task, signal, publisher);
  return prepareReview(publication, {
    repository: taskRepository(task, signal),
    review,
    checks: publicationChecks(task, signal, publisher),
    worktree: task.capture.source.root,
    describe: () => records.review(),
    update: (record) => records.reviewUpdate(record),
    retainReviewChecks: (url, observation, result) =>
      records.retainReviewChecks(url, observation, result),
    flushReviewUpdates: (url) => records.flushReviewUpdates(url, review.workComment?.bind(review)),
    written: (record) => taskRecords(task).written(record),
    validateLocal: () => task.validatePublication(branch, head, parent, candidate),
    record: (event) => task.note(event),
    externalCI,
    correctiveReview: correctiveReview(task, publication),
    withLease: (integrate) => task.journal.withStagingIntegration(integrate, signal),
  });
}

function publicationReview(task: HostTask, signal: AbortSignal, publisher: HostedGitDelivery) {
  return taskReview(task, signal, publisher.review);
}

function publicationChecks(task: HostTask, signal: AbortSignal, publisher: HostedGitDelivery) {
  const { remote } = task.capture.source;
  if (publisher.checks)
    return publisher.checks(remote, signal, taskCollaborationScope(task, signal));
  return bareRepositoryPath(remote)
    ? nativeChecksProvider
    : githubChecksProvider(task.provider(signal));
}

/** Preserve provider diagnostics without turning them into an engineering verdict. */
function recordedFailure(task: HostTask, publication: Publication, error: unknown) {
  if (error instanceof StagingCheckFailure) return error;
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
