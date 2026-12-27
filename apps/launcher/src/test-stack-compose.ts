import { loopback, loopbackServices } from './service-ports.js';
import { supervisedChecks } from '../../../packages/execution/src/test-stack-protocol.js';
import { dirname, isAbsolute, join, posix, relative } from 'node:path';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { imageDigest, stackServiceName } from '../../../packages/foundation/src/runtime-image.js';
import { npmOrigin } from './test-stack-npm.js';
import { predecessorMount, type VerifiedPredecessor } from './test-stack-predecessor.js';

export const stackPath = z.string().refine((path) => {
  const normalized = path.startsWith('./') ? path.slice(2) : path;
  return (
    normalized !== '.' &&
    normalized !== '..' &&
    normalized.length > 0 &&
    !isAbsolute(normalized) &&
    posix.normalize(normalized) === normalized &&
    !normalized.startsWith('../')
  );
});

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const predecessor = z.strictObject({
  service: stackServiceName,
  revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  archive: z.string().refine(isAbsolute),
  sha256,
  lockfile: stackPath,
  lockSha256: sha256,
  entry: stackPath,
});
export type TestStackPredecessor = z.infer<typeof predecessor>;

export const testStackConfig = z.strictObject({
  supervised: supervisedChecks.optional(),
  assembly: z
    .string()
    .regex(/^[^\s-]\S*(?: \S+)*$/)
    .optional(),
  compose: stackPath,
  loopback: loopback.optional(),
  images: z.record(z.string(), imageDigest),
  builder: imageDigest.optional(),
  npmRegistries: z.array(npmOrigin).optional(),
  predecessor: predecessor.optional(),
});
export type TestStackConfig = z.infer<typeof testStackConfig>;

const target = z
  .string()
  .refine(
    (path) =>
      posix.isAbsolute(path) &&
      posix.normalize(path) === path &&
      path !== '/' &&
      !['/proc', '/sys', '/dev'].some((root) => path === root || path.startsWith(root + '/')),
  );
const namedMount = z.strictObject({ type: z.literal('volume'), source: stackServiceName, target });
const sourceMount = z.strictObject({
  type: z.literal('bind'),
  source: z
    .string()
    .min(1)
    .refine((value) => !isAbsolute(value)),
  target,
  read_only: z.literal(true),
});

const relativePath = z
  .string()
  .min(1)
  .refine((value) => !isAbsolute(value));
const variable = z.string().regex(/^[a-zA-Z_]\w*$/);
const literal = z.union([z.string(), z.number(), z.boolean()]);
const build = z.strictObject({
  context: relativePath.default('.'),
  dockerfile: relativePath.default('Dockerfile'),
  args: z.record(variable, literal).optional(),
  target: stackServiceName.optional(),
  additional_contexts: z
    .record(stackServiceName, z.string().regex(/^(docker-image|npm-lock):\/\/.+/))
    .optional(),
});

const service = z.strictObject({
  image: z.string().min(1).optional(),
  build: z.union([relativePath.transform((context) => build.parse({ context })), build]).optional(),
  user: z
    .string()
    .regex(/^\d+(?::\d+)?$/)
    .optional(),
  command: z.array(z.string()).optional(),
  entrypoint: z.array(z.string()).optional(),
  working_dir: target.optional(),
  environment: z.record(variable, literal).optional(),
  volumes: z.array(z.discriminatedUnion('type', [namedMount, sourceMount])).optional(),
  networks: z.array(stackServiceName).optional(),
  depends_on: z
    .union([
      z.array(stackServiceName),
      z.record(
        stackServiceName,
        z.strictObject({
          condition: z.enum([
            'service_started',
            'service_healthy',
            'service_completed_successfully',
          ]),
          restart: z.boolean().optional(),
        }),
      ),
    ])
    .optional(),
  healthcheck: z
    .strictObject({
      test: z.array(z.string()),
      interval: z.string().optional(),
      timeout: z.string().optional(),
      start_period: z.string().optional(),
      retries: z.int().positive().optional(),
    })
    .optional(),
});
const localResource = z.strictObject({}).nullable();
const compose = z.strictObject({
  'x-verification-database': stackServiceName.optional(),
  name: stackServiceName.optional(),
  services: z
    .record(stackServiceName, service)
    .refine((services) => !!Object.keys(services).length),
  volumes: z.record(stackServiceName, localResource).optional(),
  networks: z.record(stackServiceName, localResource).optional(),
});
type Declaration = z.infer<typeof service>;
export interface ComposeBuild {
  context: string;
  dockerfile: string;
  args?: Record<string, string | number | boolean>;
  target?: string;
  bases: Record<string, string>;
  npmLocks?: Record<string, string>;
}

/** Read only an exported source path with no aliases at the provider boundary. */
export function stackInputPath(root: string, name: string) {
  return confinedPath(root, join(root, stackPath.parse(name)));
}

/** Allow the shared snapshot root and descendants without accepting host paths or aliases. */
function confinedPath(root: string, path: string) {
  const back = relative(root, path);
  if (back === '..' || back.startsWith('../') || realpathSync(path) !== path)
    throw new Error('Compose source path escapes the task snapshot: ' + path);
  return path;
}

/** Translate the declared stack into a provider-owned private Compose project. */
export function prepareCompose(source: string, approval: TestStackConfig) {
  const manifest = stackInputPath(source, approval.compose);
  if (!lstatSync(manifest).isFile())
    throw new Error('Compose manifest must be a regular project file');
  const model = compose.parse(parse(readFileSync(manifest, 'utf8')));
  const services = Object.fromEntries(
    Object.entries(model.services).map(([name, value]) => [
      name,
      confinedService(source, dirname(manifest), value, approval),
    ]),
  );
  const networks = [...new Set(['default', ...Object.keys(model.networks ?? {})])];
  const fixture = model['x-verification-database'];
  if (
    fixture &&
    (!Object.hasOwn(services, fixture) ||
      !services[fixture]?.image ||
      Object.hasOwn(services, proofService))
  )
    throw Error('Verification requires a pinned database service and a reserved proof name');
  return { services, networks, volumes: model.volumes, loopback: approval.loopback, fixture };
}

/** Compose only runs resolved images. Build authority stays with the receipt's provider. */
export function renderCompose(
  prepared: ReturnType<typeof prepareCompose>,
  images: Record<string, string>,
  networks: Record<string, { external: true; name: string }>,
  predecessor?: VerifiedPredecessor,
) {
  const services = Object.fromEntries(
    Object.entries(prepared.services).map(([name, item]) => {
      const settings = item.settings;
      const input = predecessor?.service === name ? predecessorMount(predecessor, settings) : {};
      return [name, { ...settings, ...input, image: images[name] }];
    }),
  );
  // Compose expands dollar signs even in generated JSON. Leave literals to their container processes.
  const spec = loopbackServices(services, networks, prepared.loopback);
  const confined = prepared.fixture
    ? { ...spec.services, [proofService]: proofProfile(images[prepared.fixture]!) }
    : spec.services;
  return JSON.stringify(
    { ...spec, services: confined, volumes: prepared.volumes },
    (_key, value) => (typeof value === 'string' ? value.replaceAll('$', () => '$$') : value),
  );
}

export const proofService = 'arc-private-proof';
/** Only the immutable database image is shared. Never inherit development data or networking. */
function proofProfile(image: string) {
  return {
    image,
    profiles: ['verification'],
    network_mode: 'none',
    pull_policy: 'never',
    cap_drop: ['ALL'],
    security_opt: ['no-new-privileges:true'],
    environment: { PGDATA: '/tmp/data', POSTGRES_HOST_AUTH_METHOD: 'trust' },
    command: ['-c', 'listen_addresses='],
  };
}

/** Admit only named immutable images, private volumes and read-only candidate mounts. */
function confinedService(
  source: string,
  manifestDirectory: string,
  declaration: Declaration,
  approval: TestStackConfig,
) {
  const { image: name, build, volumes, environment, ...settings } = declaration;
  const input = build ? resolveBuild(source, manifestDirectory, build, approval) : undefined;
  return {
    build: input,
    image: input ? undefined : approvedImage(approval, name),
    settings: {
      ...settings,
      pull_policy: 'never',
      init: true,
      security_opt: ['no-new-privileges:true'],
      cap_drop: ['ALL'],
      environment:
        environment &&
        Object.fromEntries(Object.entries(environment).map(([key, value]) => [key, String(value)])),
      volumes: volumes?.map((volume) => confinedMount(source, manifestDirectory, volume)),
    },
  };
}

/** Preserve named volumes and map source binds only into the checked snapshot. */
function confinedMount(
  root: string,
  directory: string,
  volume: NonNullable<Declaration['volumes']>[number],
) {
  return volume.type === 'bind'
    ? {
        ...volume,
        source: confinedPath(root, join(directory, volume.source)),
        bind: { create_host_path: false },
      }
    : volume;
}

/** Treat image references as names in the local approval, including build contexts. */
function approvedImage(approval: TestStackConfig, name: string | undefined) {
  if (!name || !Object.hasOwn(approval.images, name))
    throw new Error('Compose image has no provider approval: ' + name);
  return approval.images[name]!;
}

/** Resolve only local source and approved OCI inputs with the built-in BuildKit frontend. */
function resolveBuild(
  source: string,
  manifestDirectory: string,
  input: NonNullable<Declaration['build']>,
  approval: TestStackConfig,
): ComposeBuild {
  if (!approval.builder) throw new Error('Compose builds require an approved BuildKit image');
  const context = confinedPath(source, join(manifestDirectory, input.context));
  const dockerfile = confinedPath(source, join(context, input.dockerfile));
  if (!lstatSync(context).isDirectory() || !lstatSync(dockerfile).isFile())
    throw new Error('Compose build requires a local context directory and Dockerfile');
  if (/^\s*#\s*syntax\s*=/im.test(readFileSync(dockerfile, 'utf8')))
    throw new Error('Compose builds use the approved builder’s built-in Dockerfile frontend');
  const contexts = buildContexts(source, context, input.additional_contexts, approval);
  return { context, dockerfile, ...contexts, args: input.args, target: input.target };
}

/** Bind package context paths to the snapshot and base images to the provider approval. */
function buildContexts(
  source: string,
  context: string,
  configured: NonNullable<Declaration['build']>['additional_contexts'],
  approval: TestStackConfig,
) {
  const bases: Record<string, string> = Object.create(null);
  const npmLocks: Record<string, string> = Object.create(null);
  for (const [alias, name] of Object.entries(configured ?? {})) {
    if (name.startsWith('docker-image://')) {
      bases[alias] = approvedImage(approval, name.slice('docker-image://'.length));
    } else {
      const path = relativePath.parse(name.slice('npm-lock://'.length));
      const lock = confinedPath(source, join(context, path));
      if (!lstatSync(lock).isFile()) throw new Error('npm build input must be a project lockfile');
      npmLocks[alias] = lock;
    }
  }
  return { bases, npmLocks };
}
