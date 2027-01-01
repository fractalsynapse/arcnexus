import { readFileSync } from 'node:fs';
import type { Context } from 'cordis';
import type { Client } from 'pg';
import { z } from 'zod';
import {
  githubAppContentsWriteToken,
  githubAppNativeMergeCredential,
  githubMergePolicy,
  GitHubMergePublisher,
  guardedMergeBinding,
  isNativeGitHubMerge,
  applyWorkCheckpoint,
  gitWorkDispatch,
  githubGitEnvironment,
  gitRepositoryPlugin,
  repositoryMergeDispatch,
  repositoryMergeObservation,
  reconcileMergeAcknowledgment,
  gitPublisherProbe,
  gitPublisherSchema,
  branchRetirementRequest,
  type BranchRetirementResult,
  type GitPublication,
  type NativeGitHubMergeIntent,
  type GitRepositoryBinding,
  type RepositoryMergeDispatch,
  type GitPublicationResult,
} from '../../../packages/collaboration/src/index.js';
import {
  allowsGitWorkCheckpoint,
  retainedGitMergeObservation,
  retainGitMergeAcknowledgment,
  claimGitStagingDispatch,
} from '../../../packages/coordination/src/index.js';
import { readSecret } from '../../../packages/foundation/src/secret-file.js';
import { repositoryGit, validGitBranch } from '../../../packages/collaboration/src/git-process.js';
import { authenticatedPublisher } from './staging-publisher.js';

const envelope = z.strictObject({
  remote: z.url(),
  target: z.literal('staging'),
  protectedBranch: z.string().min(1).default('main'),
  workerTokenFile: z.string().min(1),
});

const config = z.discriminatedUnion('kind', [
  envelope.extend({ kind: z.literal('bare'), directory: z.string().min(1) }),
  envelope.extend({
    kind: z.literal('github'),
    publisherApp: z.int().positive(),
    appKeyFile: z.string().min(1),
    mergePolicy: githubMergePolicy.optional(),
  }),
]);

export type GitPublisher = (
  request: RepositoryMergeDispatch,
  signal: AbortSignal,
) => Promise<GitPublicationResult>;

type ObserveMerge = (
  input: z.output<typeof repositoryMergeObservation>,
  signal: AbortSignal,
) => Promise<GitPublicationResult>;

type MergeObservation = { profile: GitHubMergePublisher['profile']; read: ObserveMerge };

/** Only an authenticated transport with the exact one-shot receipt claim can dispatch Git. */
export function gitStagingPublisherApi(
  secret: string,
  publish: GitPublisher,
  binding?: Pick<GitPublication, 'remote' | 'target'>,
  observe?: MergeObservation,
  retire?: (branch: string, signal: AbortSignal) => Promise<BranchRetirementResult>,
) {
  return authenticatedPublisher(
    secret,
    publisherRequests(publish, binding, observe, retire),
    unconfirmedGitEffect,
  );
}

function publisherRequests(
  publish: GitPublisher,
  binding?: Pick<GitPublication, 'remote' | 'target'>,
  observe?: MergeObservation,
  retire?: (branch: string, signal: AbortSignal) => Promise<BranchRetirementResult>,
) {
  return async (body: unknown, signal: AbortSignal) => {
    const probe = gitPublisherProbe.safeParse(body);
    if (probe.success && binding) {
      return {
        ...probe.data,
        remote: binding.remote,
        target: binding.target,
        schema: gitPublisherSchema(),
        merge: observe?.profile ?? guardedMergeBinding,
      };
    }
    const retirement = branchRetirementRequest.safeParse(body);
    if (retirement.success)
      return retire
        ? retire(retirement.data.branch, signal)
        : { kind: 'refused', reason: 'Branch retirement is unavailable' };
    const observation = repositoryMergeObservation.safeParse(body);
    if (observation.success && observe) return observe.read(observation.data, signal);
    const dispatch = repositoryMergeDispatch.safeParse(body);
    if (!dispatch.success)
      return { kind: 'refused', reason: 'Invalid protected Git dispatch envelope' };
    return publish(dispatch.data, signal);
  };
}

function unconfirmedGitEffect() {
  return { kind: 'uncertain', reason: 'The protected publisher could not confirm the Git effect' };
}

/** Install the repository credential only in the API process holding the staging authority. */
export function gitStagingPublisherPlugin(file: string, { control }: { control: Client }) {
  const settings = config.parse(JSON.parse(readFileSync(file, 'utf8')));
  return async (context: Context) => {
    await context.use(gitRepositoryPlugin(binding(settings)));
    await context.use({
      inject: ['gitStagingRepository'],
      apply(scope: Context) {
        mountPublisher(scope, settings, control);
      },
    });
  };
}

function mountPublisher(scope: Context, settings: z.output<typeof config>, database: Client) {
  const native = nativePublisher(settings);
  if (settings.kind === 'bare') mountWorkPublisher(scope, settings, database);
  scope.provide(
    'gitStagingPublisherApi',
    gitStagingPublisherApi(
      readSecret(settings.workerTokenFile),
      protectedMerge(scope.gitStagingRepository, settings, database, native),
      settings,
      native && { profile: native.profile, read: observeNativeMerge(database, native, settings) },
      settings.kind === 'bare'
        ? retireBareBranches(settings.directory, settings.target)
        : undefined,
    ),
  );
}

function observeNativeMerge(
  database: Client,
  native: GitHubMergePublisher,
  binding: Pick<GitPublication, 'remote' | 'target'>,
): ObserveMerge {
  return async (input, signal) => {
    const { publication } = input;
    if (
      publication.remote !== binding.remote ||
      publication.target !== binding.target ||
      publication.policy !== native.profile.policy
    )
      return { kind: 'uncertain', reason: 'The retained native merge binding differs' };
    const retained = await retainedGitMergeObservation(database, input);
    if (!retained)
      return { kind: 'uncertain', reason: 'The worker does not own the retained native merge' };
    const prior = retained.acknowledgment;
    if (prior?.kind === 'refused' || prior?.kind === 'stale') return prior;
    return reconcileMergeAcknowledgment(await native.observe(publication, signal), prior);
  };
}

function protectedMerge(
  git: Context['gitStagingRepository'],
  settings: z.output<typeof config>,
  database: Client,
  native?: GitHubMergePublisher,
): GitPublisher {
  return async (input, signal) => {
    signal.throwIfAborted();
    const { publication } = input;
    if (publication.remote !== settings.remote || publication.target !== settings.target)
      return {
        kind: 'refused',
        reason: 'The requested ref is outside the trusted Git publisher binding',
      };
    if (isNativeGitHubMerge(publication) !== Boolean(native))
      return {
        kind: 'refused',
        reason: 'The requested merge adapter is outside the trusted publisher binding',
      };
    if (!(await claimGitStagingDispatch(database, input, settings.kind === 'github')))
      return {
        kind: 'uncertain',
        reason:
          'The protected publisher did not claim this receipt and evidence, or the effect was already claimed',
      };
    return isNativeGitHubMerge(publication)
      ? dispatchNativeMerge(database, native!, input.receipt, publication, signal)
      : git.publishRetained(publication, signal);
  };
}

async function dispatchNativeMerge(
  database: Client,
  publisher: GitHubMergePublisher,
  receipt: string,
  publication: NativeGitHubMergeIntent,
  signal: AbortSignal,
) {
  const result = await publisher.dispatch(publication, signal);
  await retainGitMergeAcknowledgment(database, { receipt, publication }, result);
  return result;
}

function nativePublisher(settings: z.output<typeof config>) {
  if (settings.kind !== 'github' || !settings.mergePolicy) return;
  const { remote, target, publisherApp, appKeyFile, mergePolicy: policy } = settings;
  return new GitHubMergePublisher({ remote, target, publisherApp, policy }, () =>
    githubAppNativeMergeCredential(remote, {
      appId: String(publisherApp),
      privateKey: readSecret(appKeyFile),
    }),
  );
}

function mountWorkPublisher(
  scope: Context,
  settings: Extract<z.output<typeof config>, { kind: 'bare' }>,
  database: Client,
) {
  const secret = readSecret(settings.workerTokenFile);
  const respond = authenticatedPublisher(secret, async (body, signal) => {
    signal.throwIfAborted();
    const dispatch = gitWorkDispatch.parse(body);
    const { checkpoint, pack } = dispatch;
    if (
      checkpoint.remote !== settings.remote ||
      !(await allowsGitWorkCheckpoint(database, dispatch))
    )
      throw new Error('The Git work ref is outside the active Host checkpoint');
    await applyWorkCheckpoint(
      settings.directory,
      settings.target,
      settings.protectedBranch,
      checkpoint,
      pack,
      signal,
    );
    return { retained: checkpoint.head };
  });
  scope.provide('gitWorkPublisherApi', respond);
}

function binding(settings: z.output<typeof config>): GitRepositoryBinding {
  const { remote, target: staging } = settings;
  const shared = { remote, staging, protectedBranch: settings.protectedBranch };
  if (settings.kind === 'bare') return { ...shared, kind: 'bare', directory: settings.directory };
  const { publisherApp, appKeyFile } = settings;
  return {
    ...shared,
    kind: 'push',
    directBranches: true,
    environment: async () =>
      githubGitEnvironment(
        await githubAppContentsWriteToken(remote, {
          appId: String(publisherApp),
          privateKey: readSecret(appKeyFile),
        }),
      ),
  };
}

declare module 'cordis' {
  interface Context {
    gitWorkPublisherApi?: ReturnType<typeof authenticatedPublisher>;
    gitStagingPublisherApi?: ReturnType<typeof gitStagingPublisherApi>;
  }
}

async function landedOnStaging(
  directory: string,
  branch: string,
  head: string,
  staging: string,
  signal: AbortSignal,
) {
  try {
    await repositoryGit(['merge-base', '--is-ancestor', head, staging], {
      cwd: directory,
      signal,
    });
    return true;
  } catch {
    const branchTree = (
      await repositoryGit(['rev-parse', branch + '^{tree}'], { cwd: directory, signal })
    ).trim();
    const stagingTree = (
      await repositoryGit(['rev-parse', staging + '^{tree}'], { cwd: directory, signal })
    ).trim();
    return branchTree === stagingTree;
  }
}

/** Retire only landed task branches in the publisher-owned bare repository. */
export function retireBareBranches(directory: string, staging: string) {
  return async (branch: string, signal: AbortSignal): Promise<BranchRetirementResult> => {
    if (!validGitBranch(branch) || !branch.endsWith('-task') || branch === staging)
      return { kind: 'refused', reason: 'Only landed task branches may be retired' };
    try {
      const head = (
        await repositoryGit(['for-each-ref', '--format=%(objectname)', 'refs/heads/' + branch], {
          cwd: directory,
          signal,
        })
      ).trim();
      if (!head) return { kind: 'retired', branch, absent: true };
      const landed = await landedOnStaging(directory, branch, head, staging, signal);
      if (!landed) return { kind: 'refused', reason: 'Task branch has not landed on staging' };
      await repositoryGit(['update-ref', '-d', 'refs/heads/' + branch, head], {
        cwd: directory,
        signal,
      });
      return { kind: 'retired', branch, absent: false };
    } catch (cause) {
      return {
        kind: 'refused',
        reason: 'Task branch has not landed on staging or could not be retired: ' + String(cause),
      };
    }
  };
}
