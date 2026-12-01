import { z } from 'zod';
import { githubRepository } from './repository-read.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);

export const protectedStagingRequest = z.strictObject({
  remote: z.string().refine((value) => githubRepository(value) !== null),
  target: z.string().min(1),
  branch: z.string().min(1),
  pr: z.url(),
  head: sha,
  parent: sha,
  candidate: sha,
  receipt: z.uuid(),
  run: z.int().positive(),
  worker: z.string().min(1),
});

export const guardedMergeResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('merged'), commit: sha }),
  z.object({ kind: z.literal('stale'), observedBase: sha }),
  z.object({ kind: z.literal('refused'), reason: z.string().min(1) }),
]);

export type ProtectedStagingRequest = z.output<typeof protectedStagingRequest>;
export type GuardedMergeResult = z.output<typeof guardedMergeResult>;
export type ProtectedStagingPublisher = (
  input: ProtectedStagingRequest,
  signal: AbortSignal,
) => Promise<GuardedMergeResult>;
