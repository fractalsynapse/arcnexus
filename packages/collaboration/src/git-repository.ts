import type { ExecFileException } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Context } from 'cordis';
import { readGit } from '../../foundation/src/index.js';
import {
  branchRef as ref,
  isolatedGitEnvironment,
  leasedBranchPush,
  repositoryGit,
  validGitBranch,
} from './git-process.js';
import { branchHeadArguments, observedBranchHead } from './repository-read.js';

export type GitRepositoryBinding = {
  remote: string;
  staging: string;
  protectedBranch: string;
} & (
  | { kind: 'push'; directBranches: true; environment?: () => Promise<NodeJS.ProcessEnv> }
  | { kind: 'bare'; directory: string }
);

export interface GitPublication {
  remote: string;
  target: string;
  expectedTarget: string;
  reviewedSource: string;
  tree: string;
  landing: string;
  contributor?: { remote: string; branch: string };
}

export type GitPublicationResult =
  | { kind: 'published'; commit: string }
  | { kind: 'stale'; branch: string; observed?: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'uncertain'; reason: string };

const oid = /^[a-f0-9]{40}$/;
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
    const { remote, target, contributor } = publication;
    if (remote !== this.binding.remote || target !== this.binding.staging)
      return 'Git publication is outside the authorized repository or staging ref';
    try {
      if (!validGitBranch(target)) return 'Invalid staging branch';
      if (contributor && !this.canGuardSource(contributor, target))
        return 'This Git binding cannot guard the original contributor branch and staging together';
      if (readGit(worktree, 'config', '--local', '--get', 'remote.origin.url').trimEnd() !== remote)
        return 'The publication worktree belongs to another Git repository';
      return inspectCandidate(worktree, publication);
    } catch {
      return 'The reviewed Git objects or repository binding could not be verified';
    }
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
    if (
      symbolicBranch(directory, publication.target) ||
      (publication.contributor && symbolicBranch(directory, publication.contributor.branch))
    )
      return refused('The bare Git server has a symbolic staging or contributor branch');
    try {
      await repositoryGit(bareFetch(worktree, publication.landing), { cwd: directory, signal });
    } catch {
      signal.throwIfAborted();
      return refused('The prepared Git object could not be loaded by the bare repository');
    }
    signal.throwIfAborted();
    try {
      await repositoryGit(['update-ref', '--stdin'], {
        cwd: directory,
        signal,
        input: transaction(publication),
      });
      return published(publication.landing);
    } catch (error) {
      if (signal.aborted || !gitOutput(error, 'stderr').startsWith('fatal: prepare:'))
        return uncertain();
      return compareBareRefs(directory, publication);
    }
  }

  /** Resolve a server-side adapter only for the explicitly bound bare object store. */
  private bareDirectory() {
    if (this.binding.kind !== 'bare') return undefined;
    try {
      const remote = this.binding.remote;
      const directory = realpathSync(this.binding.directory);
      if (
        remote !== pathToFileURL(directory).href ||
        readGit(directory, 'rev-parse', '--is-bare-repository').trim() !== 'true'
      )
        return undefined;
      return directory;
    } catch {
      return undefined;
    }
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

/** Compare full immutable commit IDs and the only permitted fast-forward parent. */
function inspectCandidate(
  worktree: string,
  { expectedTarget, reviewedSource, tree, landing }: GitPublication,
) {
  if (![expectedTarget, reviewedSource, tree, landing].every((id) => oid.test(id)))
    return 'Git publication requires full object identities';
  const [source, sourceTree] = commitIdentity(worktree, reviewedSource);
  const [commit, landingTree, parent] = commitIdentity(worktree, landing);
  if (
    source !== reviewedSource ||
    commit !== landing ||
    sourceTree !== tree ||
    landingTree !== tree
  )
    return 'The landing commit does not contain the exact reviewed Git tree';
  if (parent !== expectedTarget) return 'The landing commit must have the reviewed staging parent';
  return undefined;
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
    'start',
    ...(contributor
      ? ['option no-deref', `verify ${ref(contributor.branch)} ${reviewedSource}`]
      : []),
    'option no-deref',
    `update ${ref(target)} ${landing} ${expectedTarget}`,
    'prepare',
    'commit',
    '',
  ].join('\n');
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

function symbolicBranch(directory: string, branch: string) {
  try {
    readGit(directory, 'symbolic-ref', '--quiet', ref(branch));
    return true;
  } catch {
    return false;
  }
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

declare module 'cordis' {
  interface Context {
    gitRepository: GitRepository;
  }
}

/** Install Git repository access independently of tracking and review. */
export function gitRepositoryPlugin(binding: GitRepositoryBinding) {
  return (context: Context) => context.provide('gitRepository', new GitRepository(binding));
}
