import { title } from './github-transport.js';
import { GitHubIssueCreationFailure } from './issue-failure.js';
import { collaborationRecordText, type RenderedRecord } from './records.js';
import { publishedPull, type PublishedPull } from './github-pull.js';
import { z } from 'zod';

export interface VerifiedReview {
  url: string;
  source: string;
  target: string;
  landing: string;
  native?: boolean;
  record?: RenderedRecord<'comment'>;
}

export type ReviewClosureState = { requestedAfter?: string } | 'settled';

export interface ReviewClosureJournal {
  state(): ReviewClosureState | undefined;
  record(state: ReviewClosureState): void;
}

interface ReviewDocumentation {
  observe(): Promise<PublishedPull>;
  comment(body: string): Promise<void>;
  commented(body: string): Promise<boolean>;
  changeState(state: 'open' | 'closed'): Promise<PublishedPull>;
  lastClose(): Promise<{ id: string; byApp: boolean } | undefined>;
}

interface ReviewTransport {
  observe(): Promise<PublishedPull>;
  pages<T>(endpoint: string, selection: string, decode: (items: unknown[]) => T): Promise<T>;
  command(args: string[]): Promise<string>;
  app(): { id: number; actor: string };
}

interface RecordAuthor {
  actor: string;
  app?: number;
}

const authoredRecordFields = '{body,app:.performed_via_github_app.id,actor:.user.login}';

/** Publish the admitted issue text and keep the stable recovery markers out of its title. */
export async function documentWorkIssue(
  goal: string,
  taskID: string,
  goalID: string,
  subject: string,
  signal: AbortSignal,
  command: ReviewTransport['command'],
) {
  const marker = `<!-- arcnexus-goal:${goalID} -->
<!-- arcnexus-task:${taskID} -->`;
  const url = await command([
    'issue',
    'create',
    '--title',
    title(subject),
    '--body',
    `${goal}

${marker}`,
  ]).catch((cause: unknown) => {
    signal.throwIfAborted();
    throw new GitHubIssueCreationFailure(cause);
  });
  const issue = /\/issues\/(\d+)$/.exec(url)?.[1];
  if (!issue) throw new Error('GitHub did not return an issue number');
  return issue;
}

/** Resolve a previously authored progress comment before retrying the write. */
export async function documentWorkComment(
  repository: string,
  issue: string,
  record: RenderedRecord,
  pages: ReviewTransport['pages'],
  command: ReviewTransport['command'],
  author: () => Promise<RecordAuthor>,
  original?: RenderedRecord<'review'>,
) {
  if (!/^\d+$/.test(issue)) throw new Error('Invalid GitHub work record');
  const identity = await author();
  const endpoint = `repos/${repository}/issues/${issue}/comments`;
  const body = collaborationRecordText(record);
  if (original) {
    const prior = await command([
      'api',
      `repos/${repository}/pulls/${issue}`,
      '--jq',
      authoredRecordFields,
    ]);
    if (hasAuthoredRecord([JSON.parse(prior)], collaborationRecordText(original), identity, 'pull'))
      return;
  }
  const observed = await pages(endpoint, '.[]|' + authoredRecordFields, (items) =>
    hasAuthoredRecord(items, body, identity),
  );
  if (!observed)
    await command(['api', endpoint, '--method', 'POST', '--raw-field', 'body=' + body]);
}

/** Bind GitHub-specific comments and state history at the provider boundary. */
export function githubReviewDocumentation(
  repository: string,
  number: number,
  io: ReviewTransport,
): ReviewDocumentation {
  const path = `repos/${repository}`;
  const comments = `${path}/issues/${number}/comments`;
  return {
    observe: io.observe,
    commented: (body) =>
      io.pages(comments, '.[]|' + authoredRecordFields, (items) =>
        hasVerifiedReviewComment(items, body, io.app()),
      ),
    lastClose: () =>
      io.pages(
        `${path}/issues/${number}/events`,
        '.[]|select(.event == "closed")|{id:(.id|tostring),actor}',
        (items) => latestReviewClose(items, io.app().actor),
      ),
    comment: async (body) => {
      await io.command(['api', comments, '--method', 'POST', '--raw-field', 'body=' + body]);
    },
    changeState: (state) => changeReviewState(io, repository, number, state),
  };
}

async function changeReviewState(
  io: ReviewTransport,
  repository: string,
  number: number,
  state: 'open' | 'closed',
) {
  const result = await io.command([
    'api',
    `repos/${repository}/pulls/${number}`,
    '--method',
    'PATCH',
    '--raw-field',
    'state=' + state,
  ]);
  return publishedPull(JSON.parse(result), repository, { number });
}

/** Link Git evidence to the original review and retain the forge's actual state. */
export async function documentVerifiedReview(
  repository: string,
  review: VerifiedReview,
  provider: ReviewDocumentation,
  closure: ReviewClosureJournal,
) {
  const merged = review.native ? await provider.observe() : undefined;
  if (
    merged &&
    (merged.state !== 'merged' || merged.commit !== review.landing || changed(merged, review))
  )
    throw new Error('The GitHub PR does not report the verified native merge');
  const marker = `<!-- arcnexus-verified-staging:${review.landing} -->`;
  const url = `https://github.com/${repository}/commit/${review.landing}`;
  const description =
    review.record?.text ?? `Verified on staging at [${review.landing.slice(0, 8)}](${url}).`;
  const body = description + '\n\n' + marker;
  if (!(await provider.commented(body))) await provider.comment(body);
  if (merged) return merged;
  const current = await provider.observe();
  if (closure.state() === 'settled') return current;
  if (current.state === 'open' && !changed(current, review))
    return closeExact(review, provider, closure);
  return reconcileClosure(current, review, provider, closure);
}

/** Preserve a newer revision if the review advanced while GitHub processed closure. */
async function closeExact(
  review: VerifiedReview,
  provider: ReviewDocumentation,
  closure: ReviewClosureJournal,
) {
  closure.record({ requestedAfter: (await provider.lastClose())?.id });
  let observed: PublishedPull;
  try {
    await provider.changeState('closed');
    observed = await provider.observe();
  } catch (cause) {
    observed = await provider.observe();
    if (observed.state !== 'closed') throw cause;
  }
  return reconcileClosure(observed, review, provider, closure);
}

/** Resume only compensation attributable to this retained close operation. */
async function reconcileClosure(
  current: PublishedPull,
  review: VerifiedReview,
  provider: ReviewDocumentation,
  closure: ReviewClosureJournal,
) {
  if (current.state === 'closed' && changed(current, review)) {
    const state = closure.state();
    if (state && state !== 'settled') {
      const observed = await provider.lastClose();
      if (
        !observed ||
        (state.requestedAfter && BigInt(observed.id) <= BigInt(state.requestedAfter))
      )
        throw new Error('The newer review is closed and the prior close could not be attributed');
      if (observed.byApp) {
        const reopened = await provider.changeState('open');
        if (reopened.state === 'closed') throw new Error('The newer review could not be reopened');
        closure.record('settled');
        return reopened;
      }
    }
  }
  if (closure.state() !== undefined) closure.record('settled');
  return current;
}

function changed(current: PublishedPull, review: VerifiedReview) {
  return current.head !== review.source || current.target !== review.target;
}

const commentSchema = z.object({
  body: z.string().nullish(),
  app: z.int().nullish(),
  actor: z.string().nullish(),
});
const closeEvent = z.object({
  id: z.string().regex(/^\d+$/),
  actor: z.object({ login: z.string(), type: z.string() }).nullable(),
});

/** A matching user comment does not satisfy the App's documentation receipt. */
export function hasVerifiedReviewComment(
  items: unknown[],
  body: string,
  app: ReturnType<ReviewTransport['app']>,
) {
  return hasAuthoredRecord(items, body, { app: app.id, actor: app.actor });
}

/** A pull response can omit installation metadata, but always identifies its author. */
function hasAuthoredRecord(items: unknown[], body: string, author: RecordAuthor, source?: 'pull') {
  return items.some((item) => {
    const comment = commentSchema.parse(item);
    return (
      comment.body === body &&
      comment.actor === author.actor &&
      ((comment.app ?? undefined) === author.app || (source === 'pull' && comment.app == null))
    );
  });
}

/** Attribute the latest closure to the verified installation's bot. */
export function latestReviewClose(items: unknown[], actor: string) {
  const last = items
    .map((item) => closeEvent.parse(item))
    .reduce<z.output<typeof closeEvent> | undefined>(
      (latest, next) => (!latest || BigInt(next.id) > BigInt(latest.id) ? next : latest),
      undefined,
    );
  return last && { id: last.id, byApp: last.actor?.type === 'Bot' && last.actor.login === actor };
}
