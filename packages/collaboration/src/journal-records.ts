import type { RenderedRecord } from './records.js';
import type { ChangeReview, ChecksProvider, WorkTracker } from './provider-services.js';
import type { PublishedPull } from './github-pull.js';
import type { WorkRefs } from './work-refs.js';

interface Work {
  id: string;
  task: string;
  goal: string;
  description: string;
  subject: string;
}

interface Review {
  url: string;
  target: string;
  branch: string;
  title: string;
  description: string;
  closed?: PublishedPull;
}

interface Observation {
  gitWork?: Work;
  gitReviewComment?: { url: string; record: RenderedRecord };
  gitWorkComment?: { issue: string; record: RenderedRecord };
  gitChangeReview?: Review;
}

export interface CollaborationJournal {
  run: number;
  events(): readonly unknown[];
  record(observation: Record<string, unknown>): void;
}

const history = (journal: CollaborationJournal) => journal.events() as readonly Observation[];

/** Keep work tracking in the task journal for a project with no issue provider. */
export function journalWorkTracker(journal: CollaborationJournal): WorkTracker {
  return {
    async find(task, goal) {
      const work = history(journal).find(
        ({ gitWork }) => gitWork?.task === task && gitWork?.goal === goal,
      )?.gitWork;
      return work && { id: work.id };
    },
    async read(id) {
      if (!history(journal).some(({ gitWork }) => gitWork?.id === id))
        throw new Error('The retained Git work record is unavailable');
      return { id };
    },
    async comment(issue, record) {
      const prior = history(journal);
      if (!prior.some(({ gitWork }) => gitWork?.id === issue))
        throw new Error('The retained Git work record is unavailable');
      if (!prior.some(({ gitWorkComment }) => gitWorkComment?.record.key === record.key))
        journal.record({ gitWorkComment: { issue, record } });
    },
    async open(description, task, goal, subject) {
      const id = String(journal.run);
      journal.record({ gitWork: { id, description, task, goal, subject } satisfies Work });
      return { id };
    },
  };
}

/** Keep one stable Git review identity while separately observing its work and staging refs. */
export function journalChangeReview(journal: CollaborationJournal, repository: WorkRefs) {
  return new JournalChangeReview(journal, repository);
}

/** Scope internal change records to the same retained logical task as the independent verdict. */
class JournalChangeReview implements ChangeReview {
  /** Allow the check and review services to use the same durable journal across retries. */
  constructor(
    private readonly journal: CollaborationJournal,
    private readonly repository: WorkRefs,
  ) {}

  /** Retire the landed task branch through the same local work repository. */
  async deleteBranch(branch: string) {
    if (!this.repository.deleteBranch)
      throw new Error('The collaboration repository cannot delete the task branch');
    return this.repository.deleteBranch(branch);
  }

  /** Observe the current source through Git while a retained review is open. */
  async publication(branch: string) {
    const review = this.review(branch);
    if (review?.closed) return review.closed;
    if (!review) return undefined;
    const head = await this.repository.remoteHead(branch);
    if (!head) throw new Error('The retained Git review work branch is unavailable');
    return { url: review.url, head, target: review.target, state: 'open', commit: null } as const;
  }

  /** Persist the review before returning its stable identity. */
  async pull(target: string, branch: string, title: string, description: string) {
    const existing = this.review(branch);
    if (existing?.target === target) return existing.url;
    if (existing) throw new Error('The retained Git review target changed');
    const url = 'arcnexus:review:' + branch;
    this.journal.record({
      gitChangeReview: { url, target, branch, title, description } satisfies Review,
    });
    return url;
  }

  /** Retain a templated review update using the same identity as an external comment. */
  async workComment(url: string, record: RenderedRecord) {
    if (!this.review(undefined, url)) throw new Error('The retained Git review is unavailable');
    if (
      !history(this.journal).some(
        ({ gitReviewComment }) => gitReviewComment?.record.key === record.key,
      )
    )
      this.journal.record({ gitReviewComment: { url, record } });
  }

  /** Close the internal record only after verified staging and when it still matches this delivery. */
  async documentPublication({
    url,
    source,
    target,
    landing,
    record,
  }: Parameters<ChangeReview['documentPublication']>[0]) {
    const review = this.review(undefined, url);
    if (!review) throw new Error('The retained Git review is unavailable');
    const observed = await this.publication(review.branch);
    if (!observed) throw new Error('The retained Git review has no confirmed source');
    if (observed.state === 'closed' || observed.head !== source || observed.target !== target)
      return observed;
    if (record) await this.workComment(url, record);
    const closed = { ...observed, state: 'closed' as const, commit: landing };
    this.journal.record({ gitChangeReview: { ...review, closed } });
    return closed;
  }

  /** Resolve an exact retained review handle without an external PR service. */
  async boundPublication(url: string, branch?: string) {
    const review = this.review(branch, url);
    const current = review && (await this.publication(review.branch));
    if (!current) throw new Error('The retained Git review is unavailable');
    return current;
  }

  /** A bare Git work record does not convey GitHub contributor authority. */
  async contributorPullRequest(): Promise<never> {
    throw new Error('The configured review provider does not support a GitHub contributor PR');
  }

  /** Reuse the latest observation of the original record across all attempts of the task. */
  private review(branch?: string, url?: string) {
    return history(this.journal).findLast(
      ({ gitChangeReview: review }) =>
        review && (!branch || branch === review.branch) && (!url || url === review.url),
    )?.gitChangeReview;
  }
}

/** Use the captured native checks and independent verdict for a project without external CI. */
export const nativeChecksProvider: ChecksProvider = {
  async verifyCandidate(_review, _head, _target, _state, _branch, _observe, confirmBase, external) {
    if (external?.length) throw new Error('The Git-only check provider has no external CI binding');
    await confirmBase?.();
  },
  staging: {
    async policy() {
      return [];
    },
    async verify(_review, _commit, external) {
      if (external.length)
        throw new Error('The Git-only check provider has no external CI binding');
    },
  },
};
