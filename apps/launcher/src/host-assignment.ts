import { isAbsolute, normalize } from 'node:path';
import { z } from 'zod';
import { imageDigest } from '../../../packages/foundation/src/runtime-image.js';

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
      pathname === '/internal/staging-publisher'
    );
  }),
  tokenFile: local,
});

const host = z.strictObject({
  project: z.uuid(),
  remote: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/),
  revision,
  checkout: local,
  source: local.optional(),
  storage: local,
  credentials: local.optional(),
  appServer: z.literal(true).optional(),
  seedCredentials: local.optional(),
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
export const hostNoticeSchema = host
  .pick({ project: true, revision: true })
  .extend({
    id: z.uuid().optional(),
    state: z.enum(['queued', 'running']).optional(),
    parallel: z.boolean().optional(),
  })
  .refine(({ id, parallel }) => parallel === undefined || id !== undefined);

export type HostNotice = z.output<typeof hostNoticeSchema>;

export const hostAssignmentSchema = host
  .extend({
    request: z.uuid().optional(),
    parallel: z.boolean().optional(),
  })
  .refine(({ request, parallel, appServer, credentials, seedCredentials }) => {
    if (appServer) return Boolean(request && !credentials && !seedCredentials);
    return Boolean(credentials && (!parallel || (request && !seedCredentials)));
  });

export type HostAssignment = z.output<typeof hostAssignmentSchema>;

const configuredHost = host.extend({ parallelCredentials: z.array(local).optional() });

/** Trust a project and staging branch once, then resolve each assignment to an exact revision. */
export const stagedHostSchema = configuredHost.omit({ revision: true }).extend({
  source: local,
  stagingBranch: z.string().min(1),
});

export const configuredHostSchema = z
  .union([configuredHost, stagedHostSchema])
  .refine(({ appServer, credentials }) => Boolean(credentials || appServer));
export type ConfiguredHost = z.output<typeof configuredHostSchema>;
