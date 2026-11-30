import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { branchHeadArguments, observedBranchHead } from './repository-read.js';

const run = promisify(execFile);
const git = '/usr/bin/git';

/** Validate an exact Git ref before using it as a local or remote contributor branch. */
export function safeContributorBranch(branch: string) {
  return (
    branch.length > 0 &&
    !branch.startsWith('-') &&
    spawnSync(git, ['check-ref-format', 'refs/heads/' + branch], { stdio: 'ignore' }).status === 0
  );
}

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
    const { stdout } = await this.git(branchHeadArguments(this.remote, branch));
    return observedBranchHead(stdout, branch);
  }

  /** Push the verified commit with an exact prior-head lease. */
  async push(worktree: string, branch: string, head: string, previous: string) {
    await this.git(
      [
        'push',
        `--force-with-lease=refs/heads/${branch}:${previous}`,
        this.remote,
        `${head}:refs/heads/${branch}`,
      ],
      worktree,
    );
  }

  /** Ensure a contributor update retains the original commits before dispatch. */
  async assertFastForward(worktree: string, previous: string, head: string) {
    try {
      await run(git, ['merge-base', '--is-ancestor', previous, head], {
        cwd: worktree,
        signal: this.signal,
        env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, GIT_NO_REPLACE_OBJECTS: '1' },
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
    return run(
      git,
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'credential.helper=',
        '-c',
        'credential.helper=!/usr/bin/gh auth git-credential',
        ...args,
      ],
      {
        cwd,
        signal: this.signal,
        maxBuffer: Infinity,
        env: {
          ...(await this.environment()),
          GIT_TERMINAL_PROMPT: '0',
          GIT_NO_REPLACE_OBJECTS: '1',
        },
      },
    );
  }
}
