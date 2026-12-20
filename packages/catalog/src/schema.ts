import { z } from 'zod';

import { canonicalProjectRemote } from '../../collaboration/src/index.js';

export const remoteSchema = z.string().transform((value, context) => {
  const remote = canonicalProjectRemote(value);
  if (remote) return remote;
  context.addIssue({ code: 'custom', message: 'Expected a canonical project repository URL' });
  return z.NEVER;
});

export const importSchema = z.strictObject({
  remote: remoteSchema,
  credential: z.string().trim().min(1).optional(),
});

export const revisionSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);

export const projectSchema = z.strictObject({
  id: z.uuid(),
  remote: z.string(),
  revision: revisionSchema,
});
