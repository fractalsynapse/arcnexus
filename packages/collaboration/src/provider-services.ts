import type { Context } from 'cordis';
import type { GitHub, GitHubCredential } from './index.js';
import { GitHub as GitHubAdapter } from './index.js';

export interface WorkRecord {
  id: string;
  link?: string;
}

export interface WorkTracker {
  find(task: string, goal: string): Promise<WorkRecord | undefined>;
  read(id: string): Promise<WorkRecord>;
  open(goal: string, taskID: string, goalID: string, subject: string): Promise<WorkRecord>;
}

export type ChangeReview = Pick<
  GitHub,
  'publication' | 'boundPublication' | 'contributorPullRequest' | 'pull' | 'documentPublication'
>;

export interface ChecksProvider {
  verifyCandidate: GitHub['verify'];
  staging: GitHub['stagingChecks'];
}

type Bound<T> = (remote: string, signal: AbortSignal) => T;

export interface CollaborationServices {
  workTracker: Bound<WorkTracker>;
  reviewProvider: Bound<ChangeReview>;
  checksProvider: Bound<ChecksProvider>;
}

/** Select and replace tracking, review and checks independently of the Git transport. */
export function collaborationServicesPlugin(services: CollaborationServices) {
  return (context: Context) => {
    context.provide('workTracker', services.workTracker);
    context.provide('reviewProvider', services.reviewProvider);
    context.provide('checksProvider', services.checksProvider);
  };
}

/** Bind each GitHub record capability to its own trusted constructor. */
export function githubCollaborationServices(credential?: GitHubCredential): CollaborationServices {
  const bind = (remote: string, signal: AbortSignal) =>
    new GitHubAdapter(remote, signal, credential);
  return {
    workTracker: (remote, signal) => githubWorkTracker(bind(remote, signal)),
    reviewProvider: bind,
    checksProvider: (remote, signal) => githubChecksProvider(bind(remote, signal)),
  };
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
    workTracker: CollaborationServices['workTracker'];
    reviewProvider: CollaborationServices['reviewProvider'];
    checksProvider: CollaborationServices['checksProvider'];
  }
}
