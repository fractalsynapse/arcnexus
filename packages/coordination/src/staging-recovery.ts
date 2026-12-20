import { z } from 'zod';
import { runtimeImageSchema } from '../../foundation/src/runtime-image.js';

const commit = z.string().regex(/^[a-f0-9]{40}$/);
export const missingStagingPolicy = 'No native staging checks or required external CI are declared';

export const recoveryPublication = z.object({
  parent: commit,
  head: commit,
  candidate: commit,
  issue: z.string().regex(/^\d+$/),
  branch: z.string().min(1),
  target: z.string().min(1),
});

export const stagingRecoveryDeployment = z.strictObject({
  revision: commit,
  runtime: runtimeImageSchema,
});

export type RecoveryDeployment = z.output<typeof stagingRecoveryDeployment>;
export type RecoveryPublication = z.output<typeof recoveryPublication>;

export const stagingRecovery = stagingRecoveryDeployment.extend({
  receipt: z.uuid(),
  execution: z.string().min(1),
  version: z.string().regex(/^\d+$/),
  prior: stagingRecoveryDeployment,
  publication: recoveryPublication,
});

export type StagingRecovery = z.output<typeof stagingRecovery>;
