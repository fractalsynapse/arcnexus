import { isAbsolute, normalize } from 'node:path';
import { z } from 'zod';
import {
  bareRepositoryPath,
  canonicalProjectRemote,
  stagingPublisherPath,
} from '../../../packages/collaboration/src/index.js';
import {
  isolatedAttemptSchema,
  imageDigest,
} from '../../../packages/foundation/src/runtime-image.js';

const local = z
  .string()
  .refine((value) => isAbsolute(value) && normalize(value) === value && !value.includes(','));
const revision = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const base = { approvedImage: imageDigest, base: imageDigest };

const stagingPublisher = z.strictObject({
  url: z.url().refine((value) => {
    if (!URL.canParse(value)) return false;
    const { protocol, username, password, pathname, search, hash } = new URL(value);
    return (
      (protocol === 'https:' || protocol === 'http:') &&
      !username &&
      !password &&
      !search &&
      !hash &&
      pathname === stagingPublisherPath
    );
  }),
  tokenFile: local,
});

const host = z.strictObject({
  project: z.uuid(),
  remote: z.string().refine((value) => canonicalProjectRemote(value) === value),
  revision,
  checkout: local,
  source: local.optional(),
  localExploration: z.literal(true).optional(),
  storage: local,
  appServer: z.literal(true).optional(),
  database: local,
  network: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*_data$/),
  egress: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*_outbound$/)
    .optional(),
  stagingPublisher: stagingPublisher.optional(),
  github: z.strictObject({ appId: z.string().min(1), privateKeyFile: local }).optional(),
  image: z.discriminatedUnion('source', [
    z.strictObject({ ...base, source: z.literal('base') }),
    z.strictObject({
      ...base,
      source: z.literal('registry'),
      ref: z.string().regex(/^[\w][\w./:-]*@sha256:[0-9a-f]{64}$/),
    }),
    z.strictObject({
      ...base,
      source: z.literal('dockerfile'),
      baseRef: z.string().regex(/^[\w][\w./:@-]*$/),
      checkout: local,
      revision,
      dockerfile: z
        .string()
        .regex(/^(?!.*(?:^|\/)\.\.(?:\/|$))[\w./-]+$/)
        .refine((value) => !value.startsWith('/') && !value.startsWith('-')),
    }),
  ]),
});

/** A remote notice can identify a receipt, but cannot supply local runtime configuration. */
export const hostNoticeSchema = host.pick({ project: true, revision: true }).extend({
  id: z.uuid(),
  state: z.enum(['queued', 'running']).optional(),
  priority: z.enum(['focused', 'background']).optional(),
  ordinal: z.string().regex(/^\d+$/).optional(),
  yieldable: z.boolean().optional(),
  parallel: z.boolean().optional(),
  agentConcurrency: z.number().int().positive().optional(),
  stagingRecovery: z.literal(true).optional(),
});

export type HostNotice = z.output<typeof hostNoticeSchema>;

export const hostAssignmentSchema = host
  .extend({
    request: z.uuid(),
    parallel: z.boolean().optional(),
    agentConcurrency: z.number().int().positive().optional(),
    stagingRecovery: z.literal(true).optional(),
    isolatedAttempt: isolatedAttemptSchema.optional(),
  })
  .refine(
    (c) =>
      !c.isolatedAttempt ||
      (c.localExploration && c.request === c.isolatedAttempt.receipt && !c.stagingRecovery),
    'Trial requires an isolated receipt',
  )
  .refine(
    (config) =>
      !config.localExploration ||
      Boolean(
        config.source &&
        bareRepositoryPath(config.remote) &&
        !config.github &&
        config.stagingPublisher,
      ),
    'Local exploration requires a private bare repository and publisher',
  );

export type HostAssignment = z.output<typeof hostAssignmentSchema>;

/** Trust a project and staging branch once, then resolve each assignment to an exact revision. */
export const stagedHostSchema = host.omit({ revision: true }).extend({
  source: local,
  stagingBranch: z.string().min(1),
});

export const configuredHostSchema = z.union([host, stagedHostSchema]);
export type ConfiguredHost = z.output<typeof configuredHostSchema>;

const legacyHostFields = [
  'testStack',
  'testStackSocket',
  'postgresqlImage',
  'assembly',
  'assemblyWorker',
  'fixture',
  'predecessor',
  'privateSocket',
] as const;

/** Reject removed isolation configuration with an explicit migration error. */
export function parseConfiguredHosts(value: unknown) {
  for (const entry of Array.isArray(value) ? value : [value])
    if (entry && typeof entry === 'object')
      for (const field of legacyHostFields)
        if (Object.hasOwn(entry, field))
          throw new Error(
            `Legacy host.${field} is no longer supported; remove it and configure development Compose in the project.`,
          );
  return z.array(configuredHostSchema).parse(value);
}
