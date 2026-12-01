import { execFile, spawnSync } from 'node:child_process';

const git = '/usr/bin/git';

export const branchRef = (branch: string) => 'refs/heads/' + branch;

/** Validate a literal branch before using it in a command or ref transaction. */
export function validGitBranch(branch: string) {
  return (
    branch.length > 0 &&
    !branch.startsWith('-') &&
    spawnSync(git, ['check-ref-format', branchRef(branch)], { stdio: 'ignore' }).status === 0
  );
}

/** Constrain a push to one branch and an explicit expected remote head. */
export function leasedBranchPush(remote: string, branch: string, head: string, previous: string) {
  const target = branchRef(branch);
  return [
    'push',
    '--porcelain',
    '--no-follow-tags',
    '--recurse-submodules=no',
    `--force-with-lease=${target}:${previous}`,
    '--',
    remote,
    `${head}:${target}`,
  ];
}

export const isolatedGitEnvironment = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

interface GitProcessOptions {
  cwd?: string;
  signal: AbortSignal;
  input?: string | Buffer;
  binary?: boolean;
  environment?: NodeJS.ProcessEnv;
}

/** Run Git with private credentials and expose complete diagnostics for reconciliation. */
export function repositoryGit(
  args: string[],
  options: GitProcessOptions & { binary: true },
): Promise<Buffer>;
export function repositoryGit(args: string[], options: GitProcessOptions): Promise<string>;
export function repositoryGit(args: string[], options: GitProcessOptions) {
  const { cwd, signal, input, environment } = options;
  const env = {
    PATH: '/usr/bin:/bin',
    ...(environment ?? isolatedGitEnvironment),
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  };
  return new Promise<string | Buffer>((resolve, reject) => {
    const child = execFile(
      git,
      ['--no-replace-objects', ...args],
      { cwd, signal, env, encoding: options.binary ? 'buffer' : 'utf8', maxBuffer: Infinity },
      (error, stdout, stderr) =>
        error ? reject(Object.assign(error, { stdout, stderr })) : resolve(stdout),
    );
    if (input !== undefined) child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
