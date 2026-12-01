import { z } from 'zod';

export const gitObjectId = z.string().regex(/^[a-f0-9]{40}$/);

const repositoryUrl = z.url({ protocol: /^(https|ssh|file)$/ });

export const gitPublication = z.strictObject({
  remote: repositoryUrl,
  target: z.string().min(1),
  expectedTarget: gitObjectId,
  reviewedSource: gitObjectId,
  tree: gitObjectId,
  landing: gitObjectId,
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

export type GitPublication = z.output<typeof gitPublication>;
export type GitPublicationDraft = Omit<GitPublication, 'landing'>;
export type GitPublicationResult = z.output<typeof gitPublicationResult>;
export type GitStagingDispatch = z.output<typeof gitStagingDispatch>;
