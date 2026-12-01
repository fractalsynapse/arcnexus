import { decodeGitHubResponse } from './read.js';

type Query = (args: string[]) => Promise<string>;

/** Read every GitHub page and retain exact JSON values. */
export async function githubPages<T>(
  query: Query,
  endpoint: string,
  selection: string,
  decode: (items: unknown[]) => T,
) {
  const output = await query(['api', endpoint, '--paginate', '--jq', `[${selection}]|tojson`]);
  return decodeGitHubResponse(output, endpoint, () => {
    const values = output
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        const page: unknown = JSON.parse(line);
        if (!Array.isArray(page)) throw new Error('GitHub returned an invalid page');
        return page as unknown[];
      });
    return decode(values);
  });
}

/** Preserve the native provider's exact head-pinned GitHub CLI merge command. */
export function squashArguments(pr: string, head: string, issue: string) {
  return [
    'pr',
    'merge',
    pr,
    '--squash',
    '--match-head-commit',
    head,
    '--body',
    `Part of #${issue}.`,
  ];
}

/** Use only the first line of the goal as the provider title. */
export function title(goal: string) {
  return goal.trim().split('\n')[0]!;
}
