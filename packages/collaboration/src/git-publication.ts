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

export const gitPublicationResult = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('published'), commit: gitObjectId }),
  z.strictObject({
    kind: z.literal('stale'),
    branch: z.string().min(1),
    observed: gitObjectId.optional(),
  }),
  z.strictObject({ kind: z.literal('refused'), reason: z.string().min(1) }),
  z.strictObject({ kind: z.literal('uncertain'), reason: z.string().min(1) }),
]);

export const gitStagingDispatch = z.strictObject({
  publication: gitPublication,
  review: z.url().optional(),
  receipt: z.uuid(),
  run: z.int().positive(),
  worker: z.string().min(1),
});

export const gitPublisherProbe = z.strictObject({
  kind: z.literal('publisher-compatibility'),
});

export const gitPublisherCompatibility = gitPublisherProbe.extend({
  remote: repositoryUrl,
  target: z.string().min(1),
  schema: z.string().regex(/^[a-f0-9]{64}$/),
});

/** Derive the wire identity from the same input and output codecs used for actual publication. */
export function gitPublisherSchema() {
  return textDigest(
    JSON.stringify([
      z.toJSONSchema(gitStagingDispatch, { io: 'input' }),
      z.toJSONSchema(gitPublicationResult, { io: 'output' }),
    ]),
  );
}

export type GitPublication = z.output<typeof gitPublication>;
export type GitPublicationDraft = Omit<GitPublication, 'landing'>;
export type GitPublicationResult = z.output<typeof gitPublicationResult>;
export type GitStagingDispatch = z.output<typeof gitStagingDispatch>;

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
