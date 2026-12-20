import type { PublishedPull } from '../../../collaboration/src/index.js';
import { prepareReview as prepare, type Publication } from '../../src/index.js';

export const accepted: Publication = {
  target: 'staging',
  branch: '10-task',
  head: 'accepted-head',
  issue: '10',
  candidate: 'tree',
  parent: 'reviewed-base',
};
export const url = 'https://github.com/example/target/pull/20';

/** Record the exact provider calls without access to live GitHub. */
export function fixture(pull?: PublishedPull, remoteBranch?: string) {
  const calls: string[] = [];
  const effect =
    <T>(name: string, output: T) =>
    async () => {
      calls.push(name);
      return output;
    };
  const provider = {
    publication: effect('observe PR', pull),
    async remoteHead(branch: string) {
      calls.push(`observe ${branch}`);
      return branch === 'staging' ? accepted.parent : remoteBranch;
    },
    push: effect('push', undefined),
    pull: effect('open', url),
    verify: effect('verify', undefined),
    confirm: effect('confirm', undefined),
  };
  return {
    calls,
    provider,
    worktree: '/fixture/worktree',
    validateLocal: () => calls.push('validate'),
    record() {},
  };
}

/** Select each production port explicitly while testing the same modeled upstream. */
export function prepareReview(
  publication: Publication,
  actions: Omit<Parameters<typeof prepare>[1], 'repository' | 'review' | 'checks' | 'describe'> & {
    provider: FixtureProvider;
  },
) {
  const { provider, ...options } = actions;
  return prepare(publication, {
    ...options,
    describe: () => ({
      title: 'Deliver the goal',
      record: {
        key: 'review',
        kind: 'review',
        event: 'acceptance',
        template: 'fixture',
        fields: {},
        text: ['Part of #' + publication.issue, publication.correctionReview].join('\n'),
      },
    }),
    repository: provider,
    review: provider,
    checks: { verifyCandidate: provider.verify },
  });
}

export type FixtureProvider = Parameters<typeof prepare>[1]['repository'] &
  Parameters<typeof prepare>[1]['review'] & {
    verify: Parameters<typeof prepare>[1]['checks']['verifyCandidate'];
  };
