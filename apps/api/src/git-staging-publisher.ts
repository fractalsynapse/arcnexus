import { readFileSync } from 'node:fs';
import type { Context } from 'cordis';
import type { Client } from 'pg';
import { z } from 'zod';
import {
  githubAppContentsWriteToken,
  applyWorkCheckpoint,
  gitWorkDispatch,
  githubGitEnvironment,
  gitRepositoryPlugin,
  gitStagingDispatch,
  gitPublisherProbe,
  gitPublisherSchema,
  type GitPublication,
  type GitRepositoryBinding,
  type GitStagingDispatch,
  type GitPublicationResult,
} from '../../../packages/collaboration/src/index.js';
import {
  allowsGitWorkCheckpoint,
  claimGitStagingDispatch,
} from '../../../packages/coordination/src/index.js';
import { readSecret } from '../../../packages/foundation/src/secret-file.js';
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
  }),
]);

export type GitPublisher = (
  request: GitStagingDispatch,
  signal: AbortSignal,
) => Promise<GitPublicationResult>;

/** Only an authenticated transport with the exact one-shot receipt claim can dispatch Git. */
export function gitStagingPublisherApi(
  secret: string,
  publish: GitPublisher,
  binding?: Pick<GitPublication, 'remote' | 'target'>,
) {
  return authenticatedPublisher(
    secret,
    async (body, signal) => {
      const probe = gitPublisherProbe.safeParse(body);
      if (probe.success && binding) {
        const { remote, target } = binding;
        return { ...probe.data, remote, target, schema: gitPublisherSchema() };
      }
      const dispatch = gitStagingDispatch.safeParse(body);
      if (!dispatch.success)
        return { kind: 'refused', reason: 'Invalid protected Git dispatch envelope' };
      return publish(dispatch.data, signal);
    },
    () => ({
      kind: 'uncertain',
      reason: 'The protected publisher could not confirm the Git effect',
    }),
  );
}

/** Install the repository credential only in the API process holding the staging authority. */
export function gitStagingPublisherPlugin(file: string, database: Client) {
  const settings = config.parse(JSON.parse(readFileSync(file, 'utf8')));
  return async (context: Context) => {
    await context.use(gitRepositoryPlugin(binding(settings)));
    await context.use({
      inject: ['gitStagingRepository'],
      apply(scope: Context) {
        mountPublisher(scope, settings, database);
      },
    });
  };
}

function mountPublisher(scope: Context, settings: z.output<typeof config>, database: Client) {
  const publish: GitPublisher = async (input, signal) => {
    signal.throwIfAborted();
    if (
      input.publication.remote !== settings.remote ||
      input.publication.target !== settings.target
    )
      return {
        kind: 'refused',
        reason: 'The requested ref is outside the trusted Git publisher binding',
      };
    if (!(await claimGitStagingDispatch(database, input, settings.kind === 'github')))
      return {
        kind: 'uncertain',
        reason:
          'The protected publisher did not claim this receipt and evidence, or the effect was already claimed',
      };
    return scope.gitStagingRepository.publishRetained(input.publication, signal);
  };
  if (settings.kind === 'bare') mountWorkPublisher(scope, settings, database);
  scope.provide(
    'gitStagingPublisherApi',
    gitStagingPublisherApi(readSecret(settings.workerTokenFile), publish, settings),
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
