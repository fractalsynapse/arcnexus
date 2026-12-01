import { leasedBranchPush, repositoryGit } from './git-process.js';
import { branchHeadArguments, observedBranchHead } from './repository-read.js';

export { validGitBranch as safeContributorBranch } from './git-process.js';

/** Scope Git observations and effects to the trusted GitHub installation and remote. */
export class GitHubTransport {
  /** Reuse the caller's repository-scoped authorization and cancellation. */
  constructor(
    private readonly remote: string,
    private readonly signal: AbortSignal,
    private readonly environment: () => Promise<NodeJS.ProcessEnv>,
  ) {}

  /** Observe the exact fully qualified branch, preserving a missing ref. */
  async remoteHead(branch: string) {
    const stdout = await this.git(branchHeadArguments(this.remote, branch));
    return observedBranchHead(stdout, branch);
  }

  /** Push the verified commit with an exact prior-head lease. */
  async push(worktree: string, branch: string, head: string, previous: string) {
    await this.git(leasedBranchPush(this.remote, branch, head, previous), worktree);
  }

  /** Ensure a contributor update retains the original commits before dispatch. */
  async assertFastForward(worktree: string, previous: string, head: string) {
    try {
      await repositoryGit(['merge-base', '--is-ancestor', previous, head], {
        cwd: worktree,
        signal: this.signal,
        environment: { HOME: process.env.HOME },
      });
    } catch (cause) {
      this.signal.throwIfAborted();
      throw new Error('Contributor update must preserve the exact observed branch history', {
        cause,
      });
    }
  }

  /** Scope the transport credential to Git subprocesses that contact the provider. */
  private async git(args: string[], cwd?: string) {
    return repositoryGit(
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'credential.helper=',
        '-c',
        'credential.helper=!/usr/bin/gh auth git-credential',
        ...args,
      ],
      { cwd, signal: this.signal, environment: await this.environment() },
    );
  }
}

/** Scope an installation token to HTTPS Git traffic at the GitHub origin. */
export function githubGitEnvironment(token: string) {
  const credentials = Buffer.from('x-access-token:' + token).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraHeader',
    GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + credentials,
  };
}
