import { publishedPull, type PublishedPull } from './github-pull.js';
import { z } from 'zod';

export interface VerifiedReview {
  url: string;
  source: string;
  target: string;
  landing: string;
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
      io.pages(comments, '.[]|{body,app:.performed_via_github_app.id}', (items) =>
        hasVerifiedReviewComment(items, body, io.app().id),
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
  const marker = `<!-- arcnexus-verified-staging:${review.landing} -->`;
  const url = `https://github.com/${repository}/commit/${review.landing}`;
  const body = `Verified on staging at [${review.landing.slice(0, 8)}](${url}).\n\n${marker}`;
  if (!(await provider.commented(body))) await provider.comment(body);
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

const commentSchema = z.object({ body: z.string().nullish(), app: z.int().nullish() });
const closeEvent = z.object({
  id: z.string().regex(/^\d+$/),
  actor: z.object({ login: z.string(), type: z.string() }).nullable(),
});

/** A matching user comment does not satisfy the App's documentation receipt. */
export function hasVerifiedReviewComment(items: unknown[], body: string, app: number) {
  return items.some((item) => {
    const comment = commentSchema.parse(item);
    return comment.app === app && comment.body === body;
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
