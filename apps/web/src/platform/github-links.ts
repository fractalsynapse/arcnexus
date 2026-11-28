import { githubRepository } from '../../../../packages/ui/src/index.js';

export function issueLink(remote: string | undefined, issue: string) {
  const root = githubRepository(remote);
  if (root && /^\d+$/.test(issue)) return root + '/issues/' + issue;
}

export function pullLink(remote: string | undefined, url: string) {
  const root = githubRepository(remote);
  if (root && url.startsWith(root + '/pull/') && /^\d+$/.test(url.slice(root.length + 6)))
    return url;
}
