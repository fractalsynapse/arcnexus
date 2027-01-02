import type { Context } from 'cordis';
import { collaborationRecordsPlugin, type RenderedRecord } from './records.js';
import type { GitHub, GitHubCredential } from './index.js';
import { GitHub as GitHubAdapter } from './index.js';
import { bareRepositoryPath } from './repository-identity.js';
import {
  journalChangeReview,
  journalWorkTracker,
  nativeChecksProvider,
  type CollaborationJournal,
} from './journal-records.js';
import { bareWorkRefs, type WorkRefs, type WorkRepository } from './work-refs.js';

export interface WorkRecord {
  id: string;
  link?: string;
}

export interface WorkTracker {
  find(task: string, goal: string): Promise<WorkRecord | undefined>;
  read(id: string): Promise<WorkRecord>;
  comment?(id: string, record: RenderedRecord): Promise<void>;
  open(goal: string, taskID: string, goalID: string, subject: string): Promise<WorkRecord>;
}

export type ChangeReview = Pick<
  GitHub,
  'publication' | 'boundPublication' | 'contributorPullRequest' | 'pull' | 'documentPublication'
> &
  Partial<Pick<GitHub, 'workComment' | 'deleteBranch'>>;

export interface ChecksProvider {
  verifyCandidate: GitHub['verify'];
  staging: GitHub['stagingChecks'];
}

export interface CollaborationScope {
  journal: CollaborationJournal;
  repository(): WorkRefs;
}

type Bound<T> = (remote: string, signal: AbortSignal, scope?: CollaborationScope) => T;

export interface CollaborationServices {
  workRepository: WorkRepository;
  workTracker: Bound<WorkTracker>;
  reviewProvider: Bound<ChangeReview>;
  checksProvider: Bound<ChecksProvider>;
}

/** Select and replace tracking, review and checks independently of the Git transport. */
export function collaborationServicesPlugin(services: CollaborationServices) {
  return (context: Context) => {
    collaborationRecordsPlugin.apply(context);
    context.provide('workRepository', services.workRepository);
    context.provide('workTracker', services.workTracker);
    context.provide('reviewProvider', services.reviewProvider);
    context.provide('checksProvider', services.checksProvider);
  };
}

/** Bind each GitHub record capability to its own trusted constructor. */
export function githubCollaborationServices(credential?: GitHubCredential): CollaborationServices {
  const bind = (remote: string, signal: AbortSignal) =>
    openGitHubAdapter(remote, signal, credential);
  return {
    workRepository: bind,
    workTracker: (remote, signal) => githubWorkTracker(bind(remote, signal)),
    reviewProvider: bind,
    checksProvider: (remote, signal) => githubChecksProvider(bind(remote, signal)),
  };
}

/** Select the stock local or forge adapters. A trusted app may replace any binding independently. */
export function projectCollaborationServices(credential?: GitHubCredential): CollaborationServices {
  const github = githubCollaborationServices(credential);
  return {
    workRepository: (remote, signal, scope) =>
      bareRepositoryPath(remote)
        ? bareWorkRefs(remote, scope.staging, scope.protectedBranch, signal, scope.dispatch)
        : github.workRepository(remote, signal, scope),
    workTracker: (remote, signal, scope) =>
      bareRepositoryPath(remote)
        ? journalWorkTracker(requireScope(scope).journal)
        : github.workTracker(remote, signal),
    reviewProvider: (remote, signal, scope) => {
      if (!bareRepositoryPath(remote)) return github.reviewProvider(remote, signal);
      const local = requireScope(scope);
      return journalChangeReview(local.journal, local.repository());
    },
    checksProvider: (remote, signal) =>
      bareRepositoryPath(remote) ? nativeChecksProvider : github.checksProvider(remote, signal),
  };
}

/** Keep GitHub credential and client construction inside Collaboration. */
export function openGitHubAdapter(
  remote: string,
  signal: AbortSignal,
  credential?: GitHubCredential,
) {
  return new GitHubAdapter(remote, signal, credential);
}

function requireScope(scope?: CollaborationScope) {
  if (!scope) throw new Error('Git-only collaboration requires a retained task journal');
  return scope;
}

/** Keep forge-specific references at the edge of the tracker. */
export function githubWorkTracker(provider: GitHub): WorkTracker {
  const ref = (id: string) => ({
    id,
    link: `https://github.com/${provider.repository}/issues/${id}`,
  });
  return {
    async find(task, goal) {
      const id = await provider.findIssue(task, goal);
      return id ? ref(id) : undefined;
    },
    async read(id) {
      await provider.verifyIssue(id);
      return ref(id);
    },
    comment: (issue, record) => provider.workComment(issue, record),
    async open(goal, task, identity, subject) {
      return ref(await provider.issue(goal, task, identity, subject));
    },
  };
}

/** Preserve the chosen native and external check observations on their scoped binding. */
export function githubChecksProvider(provider: GitHub): ChecksProvider {
  return { verifyCandidate: provider.verify.bind(provider), staging: provider.stagingChecks };
}

declare module 'cordis' {
  interface Context {
    workRepository: WorkRepository;
    workTracker: CollaborationServices['workTracker'];
    reviewProvider: CollaborationServices['reviewProvider'];
    checksProvider: CollaborationServices['checksProvider'];
  }
}
