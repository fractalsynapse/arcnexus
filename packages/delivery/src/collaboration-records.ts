import {
  collaborationCheckResult,
  collaborationCommit,
  collaborationComparison,
  collaborationText,
  commitWording,
  reviewRationale,
  type ChangeReview,
  type RetainedRepositoryMerge,
  type GitPublicationDraft,
  type GitHubPullObservation,
  type RenderedRecord,
} from '../../collaboration/src/index.js';
import {
  acceptanceRecord,
  changeCommitType,
  changeList,
  changeOwner,
  commitSubject,
  documentedChanges,
  documentedCommits,
  messageSubject,
  publicEvidence,
  list as recordList,
  recordTitle,
  taskPlan,
  taskRecords,
  type HostTask,
} from '../../execution/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import type { Verdict } from '../../verification/src/index.js';
import type { Publication, ReviewCheckResult } from './publication.js';

type Accepted = Extract<Verdict, { kind: 'accepted' }>;
type CheckObservation = { id: string; status?: number | string | null };

const verificationSubjects: Record<ReviewCheckResult, string> = {
  pending: 'Provider verification is pending.',
  verified: 'Provider verification passed.',
  failed: 'Provider verification did not pass.',
  unavailable: 'Provider verification is unavailable.',
};

/** Render an exact publication's review and landing text from trusted Git and review observations. */
export class DeliveryRecords {
  /** Bind documentation to the same retained source and parent as the publication. */
  constructor(
    private readonly task: HostTask,
    private readonly publication: Publication,
  ) {}

  /** Render the candidate review with the current checks and accepted criteria. */
  review() {
    const { task, publication } = this;
    const changes = this.changes();
    const commits = documentedCommits(task, publication.parent, publication.head);
    const records = taskRecords(task);
    const record = records.render('review', this.identity(), {
      subject: this.title(changes),
      summary: this.summary(changes, 'review'),
      changes: [
        changeList(changes),
        this.comparison(),
        commits.length && 'Checkpoints · ' + commits.join(', '),
      ]
        .filter(Boolean)
        .join('\n\n'),
      criteria: this.criteria(),
      verification: this.verification(),
      work: this.work(),
      risks: 'Staging verification is pending.',
    });
    return {
      title: record.fields.subject ?? this.earlierReviewTitle(changes),
      record,
      written: records.isWritten(record),
    };
  }

  /** Link this delivery to the tracked work and the prior landing it corrects, if applicable. */
  private work() {
    const { issue, correctionReview } = this.publication;
    return [
      'Part of #' + issue,
      correctionReview &&
        'Corrects checks on the prior staging landing recorded in ' + correctionReview,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  /** Keep the verdict and criterion coverage together for the reviewed candidate. */
  private criteria() {
    const plan = taskPlan(this.task);
    const verdict = this.verdict();
    if (!verdict) return 'Independent review evidence is unavailable for this candidate.';
    return plan
      ? 'Independent review accepted.\n\n' +
          acceptanceRecord(this.task, plan, new Set(verdict.criteria))
      : 'Independent review accepted.';
  }

  /** Apply the comment template when an existing review needs updated candidate facts. */
  reviewUpdate(original: RenderedRecord<'review'>) {
    const { key } = original;
    return taskRecords(this.task).render('comment', 'review-update:' + key, {
      subject: 'Independent review accepted the updated candidate.',
      summary: '',
      changes: this.comparison() + '.',
      verification: '',
      next: 'Applicable delivery checks are pending.',
    });
  }

  /** Retain each distinct observed transition for this PR and exact reviewed head. */
  retainReviewChecks(pr: string, observation: GitHubPullObservation, result: ReviewCheckResult) {
    const { head, target } = this.publication;
    if (!matchesReview(observation, pr, head, target)) return;
    const records = taskRecords(this.task);
    const prefix = this.reviewChecksKey(pr);
    const previous = latestReviewChecks(records, prefix);
    const subject = verificationSubjects[result];
    const verification = reviewCheckSummary(this.task.capture.source.remote, observation);
    if (previous?.fields.subject === subject && previous.fields.verification === verification)
      return;
    const digest = textDigest(JSON.stringify([previous?.key, subject, verification]));
    records.render('comment', prefix + digest, {
      subject,
      summary: '',
      changes: '',
      verification,
      next: '',
    });
  }

  /** Reconcile only the latest head-pinned comment and leave the PR's authored prose intact. */
  async flushReviewUpdates(pr: string, comment?: ChangeReview['workComment']) {
    const records = taskRecords(this.task);
    const record = latestReviewChecks(records, this.reviewChecksKey(pr));
    if (!record || records.isWritten(record)) return;
    if (!comment) throw new Error('Provider review documentation is unavailable: ' + pr);
    await comment(pr, record);
    records.written(record);
  }

  /** Separate provider observations of other PRs and candidate revisions on replay. */
  private reviewChecksKey(pr: string) {
    return 'review-checks:' + textDigest(JSON.stringify([pr, this.identity()])) + ':';
  }

  /** Choose one stable descriptive message before Delivery prepares its immutable Git object. */
  landing() {
    const { task } = this;
    const changes = this.changes();
    return taskRecords(task).render('commit', 'landing:' + this.identity(), {
      subject: this.title(changes),
      summary: this.summary(changes),
      changes: changeList(changes),
      scope: recordList(
        taskPlan(task)?.milestones.map(({ owner, intent }) =>
          [owner, intent].filter(Boolean).join(' · '),
        ) ?? changes.map(({ path }) => path),
      ),
      work: this.work(),
    });
  }

  /** Summarize only the landed commit that actually passed staging verification. */
  delivered(commit: string) {
    const { task } = this;
    const entry = task
      .observations<{ protectedStagingVerified?: { commit: string; host: { id: string }[] } }>()
      .findLast(
        ({ protectedStagingVerified }) => protectedStagingVerified?.commit === commit,
      )?.protectedStagingVerified;
    return taskRecords(task).render('comment', 'landed:' + commit, {
      subject:
        'Verified on staging at ' + collaborationCommit(task.capture.source.remote, commit) + '.',
      summary: '',
      changes: '',
      verification: entry?.host.length
        ? 'Passed · ' + entry.host.map(({ id }) => collaborationText(id)).join(', ') + '.'
        : '',
      next: '',
    });
  }

  /** Preserve exact accepted evidence even when provider documentation must be retried. */
  private verdict() {
    const { candidate } = this.publication;
    const event = this.task
      .history()
      .findLast(
        (entry) =>
          'verdict' in entry &&
          entry.verdict.kind === 'accepted' &&
          entry.verdict.candidate === candidate,
      );
    return event && 'verdict' in event ? (event.verdict as Accepted) : undefined;
  }

  /** List candidate observations separately from later provider checks. */
  private verification() {
    const { task, publication } = this;
    const checks =
      task
        .observations<{
          verification?: { identity?: { tree: string; base: string }; checks: CheckObservation[] };
        }>()
        .findLast(
          ({ verification }) =>
            verification?.identity?.tree === publication.candidate &&
            verification.identity.base === publication.parent,
        )?.verification?.checks ?? [];
    return [
      reviewedCandidate(task.capture.source.remote, publication.head),
      candidateChecks(checks),
    ].join('\n\n');
  }

  /** Reuse the same scoped summary for the review and staging commit. */
  private title(changes: ReturnType<DeliveryRecords['changes']>) {
    return commitSubject({
      type: changeCommitType(changes),
      owner: changeOwner(this.task, changes),
      description:
        this.reviewerSubject(changes) ??
        (changes.length === 1
          ? collaborationText(changes[0]!.description)
          : recordTitle(this.task)),
      issue: this.publication.issue,
    });
  }

  /** Preserve the published subject convention for records retained before subjects were stored. */
  private earlierReviewTitle(changes: ReturnType<DeliveryRecords['changes']>) {
    return commitSubject({
      type: 'fix',
      description: this.reviewerSubject(changes) ?? recordTitle(this.task),
      issue: this.publication.issue,
    });
  }

  /** Accept reviewer wording that agrees with the changed paths. */
  private reviewerSubject(changes: ReturnType<DeliveryRecords['changes']>) {
    return messageSubject(
      this.verdict()?.commitMessage,
      changes.map(({ path }) => path),
    );
  }

  /** Keep review and commit wording bound to the retained source and target. */
  private identity() {
    const { issue, head, parent, target } = this.publication;
    return [issue, head, parent, target].join(':');
  }

  /** Describe the observed difference between the reviewed base and candidate. */
  private changes() {
    const { parent, head } = this.publication;
    return documentedChanges(this.task, parent, head);
  }

  /** Point readers to the exact review range using the bound repository. */
  private comparison() {
    const { parent, head } = this.publication;
    return collaborationComparison(this.task.capture.source.remote, parent, head);
  }

  /** Prefer accepted reviewer rationale and fall back to the observed file changes. */
  private summary(changes: ReturnType<DeliveryRecords['changes']>, destination?: 'review') {
    const wording = commitWording.safeParse(this.verdict()?.commitMessage);
    if (
      wording.success &&
      messageSubject(
        wording.data,
        changes.map(({ path }) => path),
      )
    ) {
      const prose =
        destination === 'review' ? reviewRationale(wording.data.body) : wording.data.body;
      const body = publicEvidence(this.task, prose);
      if (body) return body;
    }
    return changes.length
      ? changes.map(({ description }) => collaborationText(description) + '.').join(' ')
      : recordTitle(this.task);
  }
}

function latestReviewChecks(records: ReturnType<typeof taskRecords>, prefix: string) {
  return records.retained('comment').findLast(({ event }) => event.startsWith(prefix));
}

/** Refuse a provider read that observed a different candidate or PR target. */
function matchesReview(
  observation: GitHubPullObservation,
  pr: string,
  head: string,
  target: string,
) {
  return (
    observation.pr === pr &&
    observation.head === head &&
    [observation.pull, observation.confirmedPull].every(
      (pull) =>
        !pull ||
        (pull.url === pr && pull.head === head && pull.target === target && pull.state === 'open'),
    )
  );
}

/** Use the provider's effective checks rather than superseded runs and raw job logs. */
function reviewCheckSummary(remote: string, observation: GitHubPullObservation) {
  const checkFacts = (observation.confirmedChecks ?? observation.checks ?? []).flatMap(
    ({ name, context, status, conclusion, state }) => {
      const id = name ?? context;
      return id ? [{ id, status: providerStatus(conclusion ?? state ?? status) }] : [];
    },
  );
  const decision = observation.reviewDecision && providerStatus(observation.reviewDecision);
  return [
    reviewedCandidate(remote, observation.head),
    decision && 'Provider review · ' + decision + '.',
    candidateChecks(checkFacts, 'No provider check entries were reported.'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function reviewedCandidate(remote: string, head: string) {
  return 'Reviewed candidate ' + collaborationCommit(remote, head) + '.';
}

function providerStatus(status?: string) {
  switch (status?.toUpperCase()) {
    case 'SUCCESS':
      return 'Passed';
    case 'ERROR':
    case 'FAILURE':
      return 'Failed';
    case 'QUEUED':
    case 'IN_PROGRESS':
    case 'REQUESTED':
    case 'WAITING':
    case 'PENDING':
      return 'Pending';
    default:
      return (
        (status && status[0]!.toUpperCase() + status.slice(1).toLowerCase().replaceAll('_', ' ')) ||
        'Unavailable'
      );
  }
}

/** Group checks by their observed result, leaving skipped or unavailable checks visible. */
function candidateChecks(
  checks: readonly CheckObservation[],
  empty = 'No candidate checks were recorded.',
) {
  const groups = new Map<string, string[]>();
  for (const { id, status } of checks) {
    const result = collaborationCheckResult(status);
    const names = groups.get(result) ?? [];
    names.push(collaborationText(id));
    groups.set(result, names);
  }
  return recordList(
    [...groups]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([result, names]) => result + ' · ' + [...new Set(names)].sort().join(', ')),
    empty,
  );
}

/** Recover the original message used for a retained prepared Git effect. */
export function gitDraft(
  task: HostTask,
  publication: Publication,
  prepare = false,
): GitPublicationDraft {
  const { target, parent, head, candidate, branch, contributor } = publication;
  const { remote } = task.config.capture.source;
  const retained = retainedPublication(task, publication);
  const message = retained
    ? retained.message
    : prepare
      ? new DeliveryRecords(task, publication).landing().text
      : undefined;
  return {
    remote,
    target,
    expectedTarget: parent,
    ...(message && { message }),
    reviewedSource: head,
    tree: candidate,
    ...(contributor && { contributor: { remote, branch } }),
  };
}

function retainedPublication(task: HostTask, { target, parent, head, candidate }: Publication) {
  return task
    .observations<RetainedRepositoryMerge>()
    .map(({ gitPublication, gitMergeIntent }) => gitPublication ?? gitMergeIntent)
    .findLast(
      (entry) =>
        entry?.target === target &&
        entry.expectedTarget === parent &&
        entry.reviewedSource === head &&
        entry.tree === candidate,
    );
}

/** Distinguish provider-native merged state from guarded Git review closure. */
export function verifiedReview(
  task: HostTask,
  publication: Publication,
  url: string,
  landing: string,
  record: RenderedRecord<'comment'>,
) {
  const native = task
    .observations<RetainedRepositoryMerge>()
    .some(({ gitMergeLanded }) => gitMergeLanded?.commit === landing);
  return {
    url,
    source: publication.head,
    target: publication.target,
    landing,
    record,
    ...(native && { native }),
  };
}
