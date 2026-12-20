import type { ExecFileException } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Context } from 'cordis';
import { readGit } from '../../foundation/src/index.js';
import {
  gitObjectId,
  type GitPublication,
  type GitPublicationDraft,
  type GitPublicationResult,
} from './git-publication.js';
import {
  branchRef as ref,
  isolatedGitEnvironment,
  leasedBranchPush,
  repositoryGit,
  validGitBranch,
} from './git-process.js';
import { branchHeadArguments, observedBranchHead } from './repository-read.js';
import { directBareRepository } from './repository-identity.js';
import { guardedRefTransaction } from './git-ref-transaction.js';

export type GitRepositoryBinding = {
  remote: string;
  staging: string;
  protectedBranch: string;
} & (
  | { kind: 'push'; directBranches: true; environment?: () => Promise<NodeJS.ProcessEnv> }
  | { kind: 'bare'; directory: string }
);

const refused = (reason: string): GitPublicationResult => ({ kind: 'refused', reason });
const uncertain = (): GitPublicationResult => ({
  kind: 'uncertain',
  reason: 'Git did not confirm the conditional staging update',
});
const published = (commit: string): GitPublicationResult => ({ kind: 'published', commit });

/** Publish an exact, reviewed Git commit through trusted repository configuration. */
export class GitRepository {
  /** Bind one repository and its authorized staging target. */
  constructor(private readonly binding: GitRepositoryBinding) {
    const remote = new URL(binding.remote);
    if (
      !['https:', 'ssh:', 'file:'].includes(remote.protocol) ||
      remote.password ||
      (remote.protocol !== 'ssh:' && remote.username) ||
      remote.search ||
      remote.hash ||
      (remote.protocol === 'file:' && remote.host) ||
      (binding.kind === 'push' && binding.directBranches !== true) ||
      binding.staging === 'main' ||
      binding.staging === binding.protectedBranch
    )
      throw new Error('Invalid trusted Git publication binding');
  }

  /** Prepare the same landing object after a restart without reading mutable branch refs. */
  async prepare(worktree: string, draft: GitPublicationDraft, signal: AbortSignal) {
    signal.throwIfAborted();
    const { expectedTarget, reviewedSource, tree } = draft;
    this.requireBinding(worktree, draft);
    if (![expectedTarget, reviewedSource, tree].every((id) => gitObjectId.safeParse(id).success))
      throw new Error('Git publication requires full object identities');
    const [source, sourceTree] = commitIdentity(worktree, reviewedSource);
    if (source !== reviewedSource || sourceTree !== tree)
      throw new Error('The reviewed Git source does not contain the retained tree');
    const time = readGit(worktree, 'show', '-s', '--format=%ct', reviewedSource, '--').trim();
    const landing = await repositoryGit(
      [
        'commit-tree',
        '--no-gpg-sign',
        tree,
        '-p',
        expectedTarget,
        '-m',
        draft.message ?? `Publish reviewed source ${reviewedSource}`,
      ],
      { cwd: worktree, signal, environment: landingEnvironment(time) },
    );
    return landing.trim();
  }

  /** Prove the exact landing against an observed upstream staging head or its ancestry. */
  async observesLanding(worktree: string, publication: GitPublication, signal: AbortSignal) {
    this.requireBinding(worktree, publication);
    if (!hasFullIdentities(publication)) return false;
    const observed = await this.remoteHead(worktree, publication.target, signal);
    if (!observed) return false;
    await this.transport(
      worktree,
      [
        'fetch',
        '--no-tags',
        '--no-recurse-submodules',
        '--no-write-fetch-head',
        '--',
        this.binding.remote,
        observed,
      ],
      signal,
    );
    return (
      matchesLanding(worktree, publication) &&
      (observed === publication.landing ||
        (await includesLanding(worktree, publication.landing, observed, signal)))
    );
  }

  /** Validate the immutable objects before the adapter can advance the ref. */
  async publish(
    worktree: string,
    publication: GitPublication,
    signal: AbortSignal,
  ): Promise<GitPublicationResult> {
    signal.throwIfAborted();
    const invalid = this.validate(worktree, publication);
    if (invalid) return refused(invalid);
    return this.binding.kind === 'bare'
      ? this.transact(worktree, publication, signal)
      : this.push(worktree, publication, signal);
  }

  /** Import the reviewed objects into a private store before the trusted staging update. */
  async publishRetained(publication: GitPublication, signal: AbortSignal) {
    signal.throwIfAborted();
    const { remote, target, contributor, landing } = publication;
    if (remote !== this.binding.remote || target !== this.binding.staging)
      return refused('Git publication is outside the authorized repository or staging ref');
    if (!hasFullIdentities(publication))
      return refused('Git publication requires full object identities');
    if (contributor && !this.canGuardSource(contributor, target))
      return refused(
        'This Git binding cannot guard the original contributor branch and staging together',
      );
    const directory = await mkdtemp(join(tmpdir(), 'arc-git-publisher-'));
    try {
      const prepared = await this.materialize(directory, publication, signal).catch(() => {
        signal.throwIfAborted();
        return undefined;
      });
      if (!prepared) return refused('The trusted Git publisher could not load the reviewed source');
      if (prepared !== landing)
        return refused('The trusted Git publisher reconstructed a different landing commit');
      return await this.publish(directory, publication, signal);
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Fetch the exact reviewed objects and prepare the commit without the Host checkout. */
  private async materialize(directory: string, publication: GitPublication, signal: AbortSignal) {
    const { reviewedSource, expectedTarget, remote } = publication;
    await repositoryGit(['init', '--bare', '--template='], { cwd: directory, signal });
    await repositoryGit(['config', '--local', 'remote.origin.url', remote], {
      cwd: directory,
      signal,
    });
    await this.transport(
      directory,
      [
        'fetch',
        '--no-tags',
        '--no-recurse-submodules',
        '--no-write-fetch-head',
        '--',
        remote,
        ...new Set([reviewedSource, expectedTarget]),
      ],
      signal,
    );
    return this.prepare(directory, publication, signal);
  }

  /** Resolve the exact branch from the bound remote without changing local refs. */
  async remoteHead(worktree: string, branch: string, signal: AbortSignal) {
    if (!validGitBranch(branch)) throw new Error('Invalid Git branch');
    const [, ...args] = branchHeadArguments(this.binding.remote, branch);
    const output = await this.transport(worktree, ['ls-remote', '--symref', ...args], signal);
    if (
      output
        .split('\n')
        .some((line) => line.startsWith('ref: ') && line.endsWith('\t' + ref(branch)))
    )
      throw new Error('The remote Git branch is symbolic');
    return observedBranchHead(output, branch);
  }

  /** Bind the local objects and any contributor guard to the trusted repository. */
  private validate(worktree: string, publication: GitPublication) {
    const { target, contributor } = publication;
    try {
      this.requireBinding(worktree, publication);
    } catch (error) {
      return (error as Error).message;
    }
    if (contributor && !this.canGuardSource(contributor, target))
      return 'This Git binding cannot guard the original contributor branch and staging together';
    try {
      return inspectCandidate(worktree, publication);
    } catch {
      return 'The reviewed Git objects could not be verified';
    }
  }

  /** Check the immutable repository identity before reading or writing publication objects. */
  private requireBinding(worktree: string, { remote, target }: GitPublicationDraft) {
    if (remote !== this.binding.remote || target !== this.binding.staging)
      throw new Error('Git publication is outside the authorized repository or staging ref');
    if (!validGitBranch(target)) throw new Error('Invalid staging branch');
    if (readGit(worktree, 'config', '--local', '--get', 'remote.origin.url').trimEnd() !== remote)
      throw new Error('The publication worktree belongs to another Git repository');
  }

  /** Require a source and destination in the same authoritative ref store. */
  private canGuardSource(source: NonNullable<GitPublication['contributor']>, target: string) {
    return (
      this.binding.kind === 'bare' &&
      this.binding.remote === source.remote &&
      source.branch !== target &&
      validGitBranch(source.branch)
    );
  }

  /** Publish one ref using an explicit expected value, never an inferred tracking ref. */
  private async push(worktree: string, publication: GitPublication, signal: AbortSignal) {
    const { target, expectedTarget, landing } = publication;
    const precondition = await this.checkPushHead(worktree, publication, signal);
    if (precondition) return precondition;
    signal.throwIfAborted();
    try {
      await this.transport(
        worktree,
        leasedBranchPush(this.binding.remote, target, landing, expectedTarget),
        signal,
      );
      return published(landing);
    } catch (error) {
      if (!signal.aborted && isPushRejection(gitOutput(error, 'stdout')))
        return this.observeRejection(worktree, publication, signal);
      return uncertain();
    }
  }

  /** Only attempt a write to an observed direct branch on a host that enforces direct refs. */
  private async checkPushHead(worktree: string, publication: GitPublication, signal: AbortSignal) {
    try {
      const observed = await this.remoteHead(worktree, publication.target, signal);
      if (observed !== publication.expectedTarget)
        return { kind: 'stale' as const, branch: publication.target, observed };
    } catch {
      signal.throwIfAborted();
      return refused('The remote staging branch could not be verified as a direct Git ref');
    }
  }

  /** Read a rejected comparison without turning a failed observation into a new write. */
  private async observeRejection(
    worktree: string,
    publication: GitPublication,
    signal: AbortSignal,
  ): Promise<GitPublicationResult> {
    try {
      const observed = await this.remoteHead(worktree, publication.target, signal);
      return observed === publication.expectedTarget
        ? refused('The Git remote denied the conditional staging update')
        : { kind: 'stale', branch: publication.target, observed };
    } catch {
      return uncertain();
    }
  }

  /** Transfer reviewed objects, then compare both refs in the bare repository transaction. */
  private async transact(worktree: string, publication: GitPublication, signal: AbortSignal) {
    const directory = this.bareDirectory();
    if (!directory) return refused('The configured bare Git repository does not match its binding');
    try {
      await repositoryGit(bareFetch(worktree, publication.landing), { cwd: directory, signal });
    } catch {
      signal.throwIfAborted();
      return refused('The prepared Git object could not be loaded by the bare repository');
    }
    signal.throwIfAborted();
    try {
      const committed = await guardedRefTransaction(
        directory,
        transaction(publication),
        () => directPublicationRefs(directory, publication),
        signal,
      );
      return committed
        ? published(publication.landing)
        : refused('The bare Git server could not prove direct staging and contributor refs');
    } catch (error) {
      if (signal.aborted || !gitOutput(error, 'stderr').startsWith('fatal: prepare:'))
        return uncertain();
      return compareBareRefs(directory, publication);
    }
  }

  /** Resolve a server-side adapter only for the explicitly bound bare object store. */
  private bareDirectory() {
    if (this.binding.kind !== 'bare') return undefined;
    return directBareRepository(this.binding.remote, this.binding.directory);
  }

  /** Give only trusted repository-scoped credentials to network Git. */
  private async transport(worktree: string, args: string[], signal: AbortSignal) {
    const credentialEnvironment =
      this.binding.kind === 'push' ? await this.binding.environment?.() : undefined;
    return repositoryGit(
      ['-c', 'core.hooksPath=/dev/null', '-c', 'http.followRedirects=false', ...args],
      {
        cwd: worktree,
        signal,
        environment: { ...credentialEnvironment, ...isolatedGitEnvironment },
      },
    );
  }
}

/** Use synthetic publisher metadata that remains identical after a Host restart. */
function landingEnvironment(time: string) {
  const date = `@${time} +0000`;
  return {
    ...isolatedGitEnvironment,
    GIT_AUTHOR_NAME: 'ArcNexus',
    GIT_AUTHOR_EMAIL: 'publisher@arcnexus.invalid',
    GIT_COMMITTER_NAME: 'ArcNexus',
    GIT_COMMITTER_EMAIL: 'publisher@arcnexus.invalid',
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  };
}

/** Distinguish missing ancestry from an unavailable or interrupted Git read. */
async function includesLanding(
  worktree: string,
  landing: string,
  observed: string,
  signal: AbortSignal,
) {
  try {
    await repositoryGit(['merge-base', '--is-ancestor', landing, observed], {
      cwd: worktree,
      signal,
    });
    return true;
  } catch (error) {
    if ((error as ExecFileException).code === 1) return false;
    throw error;
  }
}

/** Compare the reviewed source and landing against the retained tree and sole parent. */
function inspectCandidate(worktree: string, publication: GitPublication) {
  if (!hasFullIdentities(publication)) return 'Git publication requires full object identities';
  const { reviewedSource, tree } = publication;
  const [source, sourceTree] = commitIdentity(worktree, reviewedSource);
  if (source !== reviewedSource || sourceTree !== tree)
    return 'The source commit does not contain the exact reviewed Git tree';
  if (!matchesLanding(worktree, publication))
    return 'The landing commit does not contain the exact reviewed Git tree and staging parent';
  return undefined;
}

function hasFullIdentities({ expectedTarget, reviewedSource, tree, landing }: GitPublication) {
  return [expectedTarget, reviewedSource, tree, landing].every(
    (id) => gitObjectId.safeParse(id).success,
  );
}

/** Prove the landing independently of the local availability of the work branch. */
function matchesLanding(worktree: string, { expectedTarget, tree, landing }: GitPublication) {
  try {
    const [commit, landingTree, parent] = commitIdentity(worktree, landing);
    return commit === landing && landingTree === tree && parent === expectedTarget;
  } catch {
    return false;
  }
}

function commitIdentity(directory: string, commit: string) {
  return readGit(directory, 'show', '-s', '--format=%H%n%T%n%P', commit, '--').split('\n');
}

function bareFetch(worktree: string, landing: string) {
  return [
    'fetch',
    '--no-tags',
    '--no-recurse-submodules',
    '--no-write-fetch-head',
    '--',
    pathToFileURL(realpathSync(worktree)).href,
    landing,
  ];
}

function transaction({
  target,
  expectedTarget,
  reviewedSource,
  landing,
  contributor,
}: GitPublication) {
  return [
    ...(contributor
      ? ['option no-deref', `verify ${ref(contributor.branch)} ${reviewedSource}`]
      : []),
    'option no-deref',
    `update ${ref(target)} ${landing} ${expectedTarget}`,
  ];
}

/** Observe the exact refs while prepared Git holds the existing ref locks. */
function directPublicationRefs(directory: string, publication: GitPublication) {
  const expected = new Map([[ref(publication.target), publication.expectedTarget]]);
  if (publication.contributor)
    expected.set(ref(publication.contributor.branch), publication.reviewedSource);
  try {
    for (const line of readGit(
      directory,
      'for-each-ref',
      '--format=%(refname)%09%(objectname)%09%(symref)',
      ...expected.keys(),
    ).split('\n')) {
      const [branch, head, alias] = line.split('\t');
      if (branch && alias === '' && expected.get(branch) === head) expected.delete(branch);
    }
    return !expected.size;
  } catch {
    return false;
  }
}

function compareBareRefs(directory: string, publication: GitPublication): GitPublicationResult {
  const observedTarget = localHead(directory, publication.target);
  if (observedTarget !== publication.expectedTarget)
    return { kind: 'stale', branch: publication.target, observed: observedTarget };
  if (publication.contributor) {
    const branch = publication.contributor.branch;
    const observed = localHead(directory, branch);
    if (observed !== publication.reviewedSource) return { kind: 'stale', branch, observed };
  }
  return refused('The bare Git server refused the staged ref transaction before committing');
}

function localHead(directory: string, branch: string) {
  try {
    return readGit(directory, 'rev-parse', '--verify', ref(branch)).trim();
  } catch {
    return undefined;
  }
}

function isPushRejection(output: string) {
  return output
    .split('\n')
    .some((line) => /^!\t[^\t]+\t(?:\[rejected\] \(stale info\)|\[remote rejected\])/.test(line));
}

type GitFailure = ExecFileException & { stdout: string; stderr: string };

function gitOutput(error: unknown, key: 'stdout' | 'stderr') {
  return typeof (error as Partial<GitFailure> | null)?.[key] === 'string'
    ? (error as GitFailure)[key]
    : '';
}

export type GitRepositoryService = Pick<
  GitRepository,
  'prepare' | 'observesLanding' | 'publish' | 'remoteHead'
>;

declare module 'cordis' {
  interface Context {
    gitRepository: GitRepositoryService;
    gitStagingRepository: Pick<GitRepository, 'publishRetained'>;
  }
}

/** Install Git repository access independently of tracking and review. */
export function gitRepositoryPlugin(binding: GitRepositoryBinding) {
  return (context: Context) => {
    const repository = new GitRepository(binding);
    context.provide('gitRepository', repository);
    context.provide('gitStagingRepository', repository);
  };
}
