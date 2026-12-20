import { execFile, spawn, spawnSync } from 'node:child_process';

const git = '/usr/bin/git';
const repositoryArguments = (args: string[]) => ['--no-replace-objects', ...args];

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

function gitEnvironment(environment: NodeJS.ProcessEnv = isolatedGitEnvironment) {
  return {
    PATH: '/usr/bin:/bin',
    ...environment,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  };
}

/** Open a Git transaction whose prepare and commit acknowledgments are read separately. */
export function openRepositoryGit(args: string[], cwd: string, signal: AbortSignal) {
  return spawn(git, repositoryArguments(args), { cwd, signal, env: gitEnvironment() });
}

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
  return new Promise<string | Buffer>((resolve, reject) => {
    const child = execFile(
      git,
      repositoryArguments(args),
      {
        cwd,
        signal,
        env: gitEnvironment(environment),
        encoding: options.binary ? 'buffer' : 'utf8',
        maxBuffer: Infinity,
      },
      (error, stdout, stderr) =>
        error ? reject(Object.assign(error, { stdout, stderr })) : resolve(stdout),
    );
    if (input !== undefined) child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
