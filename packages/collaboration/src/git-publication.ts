import { z } from 'zod';
import { textDigest } from '../../foundation/src/index.js';

export const gitObjectId = z.string().regex(/^[a-f0-9]{40}$/);

const repositoryUrl = z.url({ protocol: /^(https|ssh|file)$/ });

export const gitPublication = z.strictObject({
  remote: repositoryUrl,
  target: z.string().min(1),
  expectedTarget: gitObjectId,
  reviewedSource: gitObjectId,
  tree: gitObjectId,
  landing: gitObjectId,
  message: z.string().min(1).optional(),
  contributor: z.strictObject({ remote: repositoryUrl, branch: z.string().min(1) }).optional(),
});

const resultEvidence = {
  providerRequest: z.string().min(1).optional(),
};

export const gitPublicationResult = z.discriminatedUnion('kind', [
  z.strictObject({ ...resultEvidence, kind: z.literal('published'), commit: gitObjectId }),
  z.strictObject({
    ...resultEvidence,
    kind: z.literal('stale'),
    branch: z.string().min(1),
    observed: gitObjectId.optional(),
  }),
  z.strictObject({ ...resultEvidence, kind: z.literal('refused'), reason: z.string().min(1) }),
  z.strictObject({
    ...resultEvidence,
    kind: z.literal('uncertain'),
    reason: z.string().min(1),
    observedLanding: gitObjectId.optional(),
  }),
]);

const schemaIdentity = z.string().regex(/^[a-f0-9]{64}$/);

const guardedBinding = z.strictObject({ adapter: z.literal('guarded-git') });
const nativeGitHubBinding = z.strictObject({
  adapter: z.literal('github-pr'),
  policy: schemaIdentity,
});
const repositoryMergeBinding = z.discriminatedUnion('adapter', [
  guardedBinding,
  nativeGitHubBinding,
]);
export const guardedMergeBinding = guardedBinding.parse({ adapter: 'guarded-git' });

export const nativeGitHubMergeIntent = gitPublication
  .omit({ landing: true, contributor: true })
  .extend({
    ...nativeGitHubBinding.shape,
    message: z.string().min(1),
    sourceBranch: z.string().min(1),
    review: z.url(),
  });

const repositoryMergeIntent = z.union([gitPublication, nativeGitHubMergeIntent]);
const dispatchBinding = z.strictObject({
  receipt: z.uuid(),
  run: z.int().positive(),
  worker: z.string().min(1),
});

export const gitStagingDispatch = dispatchBinding.extend({
  publication: gitPublication,
  review: z.url().optional(),
});

export const repositoryMergeDispatch = gitStagingDispatch.extend({
  publication: repositoryMergeIntent,
});

export const repositoryMergeObservation = dispatchBinding.omit({ run: true }).extend({
  kind: z.literal('observe-native-merge'),
  publication: nativeGitHubMergeIntent,
});

export const gitPublisherProbe = z.strictObject({
  kind: z.literal('publisher-compatibility'),
});

export const gitPublisherCompatibility = gitPublisherProbe.extend({
  remote: repositoryUrl,
  target: z.string().min(1),
  schema: schemaIdentity,
  merge: repositoryMergeBinding,
});

/** Derive the wire identity from the codecs used for actual dispatch and reconciliation. */
export function gitPublisherSchema() {
  return textDigest(
    JSON.stringify([
      z.toJSONSchema(repositoryMergeDispatch, { io: 'input' }),
      z.toJSONSchema(repositoryMergeObservation, { io: 'input' }),
      z.toJSONSchema(gitPublicationResult, { io: 'output' }),
      z.toJSONSchema(gitPublisherCompatibility, { io: 'output' }),
    ]),
  );
}

export type GitPublication = z.output<typeof gitPublication>;
export type GitPublicationDraft = Omit<GitPublication, 'landing'>;
export type GitPublicationResult = z.output<typeof gitPublicationResult>;
export type GitStagingDispatch = z.output<typeof gitStagingDispatch>;
export type NativeGitHubMergeIntent = z.output<typeof nativeGitHubMergeIntent>;
export type RepositoryMergeIntent = z.output<typeof repositoryMergeIntent>;
export type RepositoryMergeDispatch = z.output<typeof repositoryMergeDispatch>;
export type RepositoryMergeBinding = z.output<typeof repositoryMergeBinding>;

export function isNativeGitHubMerge(
  intent: RepositoryMergeIntent,
): intent is NativeGitHubMergeIntent {
  return 'adapter' in intent;
}

export interface RetainedRepositoryMerge {
  gitPublication?: GitPublication;
  gitMergeIntent?: NativeGitHubMergeIntent;
  gitMergeLanded?: { intent: NativeGitHubMergeIntent; commit: string };
}

/** Preserve the historical Git journal shape and distinguish a native intent from its outcome. */
export function mergeIntentEvent(intent: RepositoryMergeIntent) {
  return isNativeGitHubMerge(intent) ? { gitMergeIntent: intent } : { gitPublication: intent };
}

/** Read exact landed identities without treating an unconfirmed native intent as a landing. */
export function landedMergePublication(event: RetainedRepositoryMerge): GitPublication | undefined {
  const native = event.gitMergeLanded;
  return native ? { ...native.intent, landing: native.commit } : event.gitPublication;
}

/** The worker can supply objects only for its checked and recorded work ref. */
export const gitWorkCheckpoint = z.strictObject({
  remote: repositoryUrl,
  branch: z.string().regex(/^\d+-task$/),
  head: gitObjectId,
  previous: gitObjectId.optional(),
});

export const gitWorkDispatch = z.strictObject({
  checkpoint: gitWorkCheckpoint,
  receipt: z.uuid(),
  run: z.int().positive(),
  worker: z.string().min(1),
  pack: z.base64(),
});

export type GitWorkCheckpoint = z.output<typeof gitWorkCheckpoint>;
export type GitWorkDispatch = z.output<typeof gitWorkDispatch>;
export type WorkCheckpointPublisher = (
  input: Omit<GitWorkDispatch, 'receipt' | 'worker'>,
  signal: AbortSignal,
) => Promise<void>;

export const stagingPublisherPath = '/internal/staging-publisher';
export const workCheckpointPath = stagingPublisherPath + '/work';
export const branchRetirementRequest = z.object({
  kind: z.literal('retire-branch'),
  branch: z.string().min(1),
});
export const branchRetirementResult = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('retired'),
    branch: z.string().min(1),
    absent: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('refused'), reason: z.string().min(1) }),
]);
export type BranchRetirementRequest = z.output<typeof branchRetirementRequest>;
export type BranchRetirementResult = z.output<typeof branchRetirementResult>;
