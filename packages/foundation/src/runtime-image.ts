import { z } from 'zod';

export const imageDigest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const runtimeImageSchema = z.strictObject({ image: imageDigest, base: imageDigest });
export type RuntimeImage = z.output<typeof runtimeImageSchema>;
const trialHead = z.string().regex(/^[a-f0-9]{40}$/);
/** Operator-selected isolated benchmark boundary, separate from ordinary worker recovery. */
export const isolatedAttemptSchema = z.strictObject({
  receipt: z.uuid(),
  execution: z.string().regex(/^[a-f0-9]{64}$/),
  node: z.string().min(1),
  priorDeadline: z.int().positive(),
  returnToTesting: z
    .strictObject({
      authority: trialHead,
      ordinal: z.int().positive(),
      log: z.string().min(1),
      question: z.string().min(1),
      research: z.string().min(1).optional(),
    })
    .optional(),
  startedAt: z.int().positive(),
  taskHead: trialHead,
  head: trialHead,
  approval: z.string().trim().min(1),
});
export type IsolatedAttempt = z.infer<typeof isolatedAttemptSchema>;
export const hostedReady = 'ArcNexus Host ready';
export const stackServiceName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
