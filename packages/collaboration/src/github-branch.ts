import { validGitBranch } from './git-process.js';

/** Delete a landed issue branch through the scoped provider API; absent branches are complete. */
export async function deleteGitHubBranch(
  branch: string,
  repository: string,
  remoteHead: (branch: string) => Promise<string | undefined>,
  command: (args: string[]) => Promise<string>,
) {
  if (!validGitBranch(branch) || [repository, 'staging', 'main'].includes(branch))
    throw new Error('Cannot delete this Git branch');
  if (!(await remoteHead(branch))) return;
  try {
    await command([
      'api',
      '--method',
      'DELETE',
      `repos/${repository}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`,
    ]);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (/404|422|Reference does not exist|No ref found/i.test(message)) return;
    throw cause;
  }
}
