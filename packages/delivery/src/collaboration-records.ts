import {
  collaborationCommit,
  collaborationText,
  commitWording,
  type GitPublication,
  type GitPublicationDraft,
  type RenderedRecord,
} from '../../collaboration/src/index.js';
import {
  acceptanceRecord,
  documentedCommits,
  documentedPaths,
  messageSubject,
  list as recordList,
  recordTitle,
  taskPlan,
  taskRecords,
  type HostTask,
} from '../../execution/src/index.js';
import type { Verdict } from '../../verification/src/index.js';
import type { Publication } from './publication.js';

type Accepted = Extract<Verdict, { kind: 'accepted' }>;
type CheckObservation = { id: string; status?: number | string | null };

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
    const plan = taskPlan(task);
    const verdict = this.verdict();
    const record = taskRecords(task).render('review', this.identity(), {
      summary: collaborationText(task.goal),
      changes: documentedCommits(task, publication.parent, publication.head),
      criteria:
        plan && verdict
          ? 'Independent review accepted.\n\n' + acceptanceRecord(plan, new Set(verdict.criteria))
          : 'Applicable independent review evidence is retained in the run.',
      verification: this.verification(),
      work:
        'Part of #' +
        publication.issue +
        (publication.correctionReview
          ? '\n\nCorrects checks on the prior staging landing recorded in ' +
            publication.correctionReview
          : ''),
      risks: 'See the applicable acceptance evidence. Post-landing observations are pending.',
    });
    return { title: this.title(), record, written: taskRecords(task).isWritten(record) };
  }

  /** Apply the comment template when an existing review needs updated candidate facts. */
  reviewUpdate(original: RenderedRecord<'review'>) {
    const { fields, key } = original;
    return taskRecords(this.task).render('comment', 'review-update:' + key, {
      subject: 'Reviewed candidate update',
      summary: fields.summary!,
      changes: fields.changes!,
      verification: fields.criteria! + '\n\n' + fields.verification!,
      next: 'Continue with the applicable staging checks.',
    });
  }

  /** Choose one stable descriptive message before Delivery prepares its immutable Git object. */
  landing() {
    const { task, publication } = this;
    const wording = commitWording.safeParse(this.verdict()?.commitMessage);
    const paths = committedPaths(task, publication);
    const description =
      wording.success && messageSubject(wording.data, paths)
        ? collaborationText(wording.data.body)
        : 'Land the independently accepted changes.';
    return taskRecords(task).render('commit', 'landing:' + this.identity(), {
      subject: this.title(),
      summary: description || 'Land the independently accepted changes.',
      changes: documentedCommits(task, publication.parent, publication.head, false),
      scope: recordList(
        taskPlan(task)?.milestones.map(({ owner, intent }) =>
          [owner, intent].filter(Boolean).join(' · '),
        ) ?? paths,
      ),
      work: 'Part of #' + publication.issue,
    });
  }

  /** Summarize only the landed commit that actually passed staging verification. */
  delivered(commit: string) {
    const { task, publication } = this;
    const entry = task
      .observations<{ protectedStagingVerified?: { commit: string; host: { id: string }[] } }>()
      .findLast(
        ({ protectedStagingVerified }) => protectedStagingVerified?.commit === commit,
      )?.protectedStagingVerified;
    return taskRecords(task).render('comment', 'landed:' + commit, {
      subject: 'Verified on staging',
      summary: recordTitle(task),
      changes:
        'Landed ' +
        collaborationCommit(task.capture.source.remote, commit) +
        '\n\n' +
        documentedCommits(task, publication.parent, publication.head),
      verification: entry?.host.length
        ? recordList(entry.host.map(({ id }) => id + ' passed on the landed commit'))
        : 'Applicable staging verification passed.',
      next: 'The staging delivery is complete.',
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
      'Reviewed source ' + collaborationCommit(task.capture.source.remote, publication.head),
      recordList(
        checks.map(
          ({ id, status }) => id + ' · ' + (status === 0 ? 'Passed' : (status ?? 'Unavailable')),
        ),
        'No acceptance checks were recorded.',
      ),
      'Applicable provider and staging checks are pending.',
    ].join('\n\n');
  }

  /** Reuse the same scoped summary for the review and staging commit. */
  private title() {
    const { task, publication } = this;
    const summary =
      messageSubject(this.verdict()?.commitMessage, committedPaths(task, publication)) ??
      recordTitle(task);
    return 'fix: ' + summary + ' (#' + publication.issue + ')';
  }

  /** Keep review and commit wording bound to the retained source and target. */
  private identity() {
    const { issue, head, parent, target } = this.publication;
    return [issue, head, parent, target].join(':');
  }
}

function committedPaths(task: HostTask, publication: Publication) {
  const source = task.capture.source.root;
  return documentedPaths(source, publication.parent, publication.head);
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
    .observations<{ gitPublication?: GitPublication }>()
    .findLast(
      ({ gitPublication: entry }) =>
        entry?.target === target &&
        entry.expectedTarget === parent &&
        entry.reviewedSource === head &&
        entry.tree === candidate,
    )?.gitPublication;
}
