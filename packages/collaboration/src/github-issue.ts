/** Correlate an uncertain issue creation through the exact hosted task marker. */
export async function findGitHubIssue(
  taskID: string,
  goalID: string,
  repository: string,
  pages: <T>(endpoint: string, selection: string, decode: (items: unknown[]) => T) => Promise<T>,
) {
  if (![taskID, goalID].every((id) => /^[a-f0-9]{64}$/.test(id)))
    throw new Error('Invalid goal or task identity');
  const search = encodeURIComponent(`repo:${repository} ${goalID} in:body`);
  const issues = await pages(
    `search/issues?q=${search}`,
    '.items[]|{number,body}',
    (items) => items as { number: number; body: string }[],
  );
  const actual = issues.filter(({ body }) => body.endsWith(`<!-- arcnexus-task:${taskID} -->`));
  if (actual.length > 1) throw new Error(`Ambiguous GitHub issues for task ${taskID}`);
  return actual[0] && String(actual[0].number);
}

/** Confirm the exact recorded issue is still present in the captured repository. */
export async function verifyGitHubIssue(
  issue: string,
  repository: string,
  query: (args: string[]) => Promise<string>,
) {
  if (!/^\d+$/.test(issue)) throw new Error('Invalid recorded GitHub issue');
  const observed = JSON.parse(await query(['api', `repos/${repository}/issues/${issue}`]));
  if (String(observed.number) !== issue || observed.pull_request)
    throw new Error(`GitHub issue #${issue} could not be verified`);
}
