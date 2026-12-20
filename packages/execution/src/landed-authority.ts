import { projectCatalogPath, type Capture } from '../../architecture/src/index.js';
import {
  landedMergePublication,
  type RetainedRepositoryMerge,
} from '../../collaboration/src/index.js';
import type { StagingLanding } from '../../coordination/src/index.js';
import type { StagingFailureLanding } from '../../delivery/src/index.js';
import { requiresArchitectureApproval } from './edits.js';
import { git, gitChangedPaths } from './git.js';
import type { HostTask } from './index.js';

export interface ArchitectureAdoption {
  id: string;
  before: string;
  revision: string;
  receipt: string;
}

export interface StagingPreparation {
  expected: string;
  revision: string;
  landing?: string;
}

interface LandingObservation extends RetainedRepositoryMerge {
  architectureAdoption?: ArchitectureAdoption;
  gitLandingConfirmed?: string;
  protectedStagingVerified?: StagingLanding;
  stagingCheckFailure?: { landing: StagingFailureLanding };
  stagingPreparation?: StagingPreparation;
}

/** Compare both captured versions so additions and removals of declared authority are covered. */
export function requireUnchangedAuthority(before: Capture, after: Capture, policy?: 'staging') {
  const changed = gitChangedPaths(
    before.source.root,
    before.source.revision,
    after.source.revision,
  ).find(
    (path) =>
      (policy !== 'staging' || path !== projectCatalogPath) &&
      (requiresArchitectureApproval(before, path) || requiresArchitectureApproval(after, path)),
  );
  if (changed)
    throw new Error(`Reconcile the changed staging authority before retrying: ${changed}`);
}

/** Recover adopted authority only for the same receipt's exact failed Git landing. */
export function failedLandingAdoption(task: HostTask, landing: string, revision: string) {
  const history = task.observations<LandingObservation>();
  const published = confirmedPublication(task, history, landing);
  const { root } = task.config.capture.source;
  if (!descendsFrom(root, revision, landing))
    throw new Error('Current staging does not contain the failed landing');
  return history.findLast(
    ({ architectureAdoption }) =>
      architectureAdoption &&
      descendsFrom(root, published.reviewedSource, architectureAdoption.revision),
  )?.architectureAdoption;
}

/** Prove the remote, target, receipt, sole parent and tree of the retained failed squash. */
function confirmedPublication(
  task: HostTask,
  history: readonly LandingObservation[],
  landing: string,
) {
  const failed = history.findLast(
    ({ stagingCheckFailure }) => stagingCheckFailure?.landing.commit === landing,
  )?.stagingCheckFailure?.landing;
  const published = history
    .map(landedMergePublication)
    .findLast((entry) => entry?.landing === landing);
  const { root, remote } = task.config.capture.source;
  if (
    !failed ||
    !published ||
    !task.journal.stagingReceipt ||
    failed.receipt !== task.journal.stagingReceipt ||
    failed.target !== task.config.base ||
    failed.target !== published.target ||
    failed.parent !== published.expectedTarget ||
    failed.tree !== published.tree ||
    published.remote !== remote ||
    !history.some(({ gitLandingConfirmed }) => gitLandingConfirmed === landing) ||
    git(root, 'show', '-s', '--format=%P%n%T', landing) !== `${failed.parent}\n${failed.tree}`
  )
    throw new Error(
      'Repair requires the exact confirmed staging landing and retained check failure',
    );
  return published;
}

/** An approved guide may be reused at its recorded repair base after a squash landing. */
export function retainedLandedAdoption(task: HostTask, id: string) {
  const revision = task.config.capture.source.revision;
  const landing = retainedFailedLanding(task, revision);
  return landing ? failedLandingAdoption(task, landing, revision)?.id === id : false;
}

type VerifiedPolicy = { parent: string; tree: string };

/** Match historical reads using this child's exact, already verified Git effect. */
export function verifiedStagingProgress(task: HostTask, baseline: string, policy?: VerifiedPolicy) {
  const { root, remote, revision } = task.config.capture.source;
  const history = task.observations<LandingObservation>();
  const publication = history.map(landedMergePublication).findLast(Boolean);
  if (
    !publication ||
    publication.remote !== remote ||
    publication.target !== task.config.base ||
    publication.expectedTarget !== baseline ||
    (policy && (policy.parent !== baseline || policy.tree !== publication.tree))
  )
    return false;
  const { landing, target, tree } = publication;
  return (
    history.some(({ gitLandingConfirmed }) => gitLandingConfirmed === landing) &&
    history.some(
      ({ protectedStagingVerified: proof }) =>
        proof?.commit === landing &&
        proof.parent === baseline &&
        proof.tree === tree &&
        proof.target === target,
    ) &&
    git(root, 'show', '-s', '--format=%P%n%T', landing) ===
      `${baseline}
${tree}` &&
    descendsFrom(root, revision, landing)
  );
}

/** Carry the same adopted landing when staging advances again during a correction. */
export function retainedFailedLanding(task: HostTask, revision: string) {
  return task
    .observations<LandingObservation>()
    .findLast(({ stagingPreparation }) => stagingPreparation?.revision === revision)
    ?.stagingPreparation?.landing;
}

/** Recover the confirmed landing whose first preparation needs a checked conflict resolution. */
export function failedChildLanding(task: HostTask, base: string) {
  return task
    .observations<LandingObservation>()
    .findLast(({ stagingCheckFailure }) => stagingCheckFailure?.landing.parent === base)
    ?.stagingCheckFailure?.landing.commit;
}

function descendsFrom(root: string, head: string, base: string) {
  return git(root, 'merge-base', head, base) === base;
}
