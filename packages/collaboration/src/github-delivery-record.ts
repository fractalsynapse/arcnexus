import type { PublishedPull } from './github-pull.js';

export interface VerifiedReview {
  url: string;
  source: string;
  target: string;
  landing: string;
}

interface ReviewDocumentation {
  observe(): Promise<PublishedPull>;
  comment(body: string): Promise<void>;
  commented(marker: string): Promise<boolean>;
  changeState(state: 'open' | 'closed'): Promise<PublishedPull>;
}

/** Link Git evidence to the original review and retain the forge's actual state. */
export async function documentVerifiedReview(
  repository: string,
  review: VerifiedReview,
  provider: ReviewDocumentation,
) {
  const marker = `<!-- arcnexus-verified-staging:${review.landing} -->`;
  if (!(await provider.commented(marker))) {
    const url = `https://github.com/${repository}/commit/${review.landing}`;
    await provider.comment(
      `Verified on staging at [${review.landing.slice(0, 8)}](${url}).\n\n${marker}`,
    );
  }
  const current = await provider.observe();
  if (current.state !== 'open' || changed(current, review)) return current;
  return closeExact(review, provider);
}

/** Preserve a newer revision if the review advanced while GitHub processed closure. */
async function closeExact(review: VerifiedReview, provider: ReviewDocumentation) {
  let observed: PublishedPull;
  try {
    await provider.changeState('closed');
    observed = await provider.observe();
  } catch (cause) {
    observed = await provider.observe();
    if (observed.state !== 'closed') throw cause;
  }
  if (observed.state === 'closed' && changed(observed, review)) return provider.changeState('open');
  return observed;
}

function changed(current: PublishedPull, review: VerifiedReview) {
  return current.head !== review.source || current.target !== review.target;
}
