import { dirname, isAbsolute, join, posix, relative } from 'node:path';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { imageDigest } from '../../../packages/foundation/src/runtime-image.js';
import { stackServiceName } from '../../../packages/execution/src/test-stack-protocol.js';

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

export const testStackConfig = z.strictObject({
  compose: stackPath,
  images: z.record(z.string(), imageDigest),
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

const service = z.strictObject({
  image: z.string().min(1),
  user: z
    .string()
    .regex(/^\d+(?::\d+)?$/)
    .optional(),
  command: z.array(z.string()).optional(),
  entrypoint: z.array(z.string()).optional(),
  working_dir: target.optional(),
  environment: z
    .record(z.string().regex(/^[a-zA-Z_]\w*$/), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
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
  name: stackServiceName.optional(),
  services: z
    .record(stackServiceName, service)
    .refine((services) => !!Object.keys(services).length),
  volumes: z.record(stackServiceName, localResource).optional(),
  networks: z.record(stackServiceName, localResource).optional(),
});
type Declaration = z.infer<typeof service>;

const privateNetwork = {
  driver: 'bridge',
  internal: true,
  driver_opts: { 'com.docker.network.bridge.gateway_mode_ipv4': 'isolated' },
};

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
  const networks = Object.fromEntries(
    ['default', ...Object.keys(model.networks ?? {})].map((network) => [network, privateNetwork]),
  );
  const images = Object.fromEntries(
    Object.entries(services).map(([name, item]) => [name, item.image]),
  );
  // Compose expands dollar signs even in generated JSON. Leave literals to their container processes.
  const definition = JSON.stringify(
    { services, networks, volumes: model.volumes },
    (_key, value) => (typeof value === 'string' ? value.replaceAll('$', () => '$$') : value),
  );
  return { definition, services, images };
}

/** Admit only named immutable images, private volumes and read-only candidate mounts. */
function confinedService(
  source: string,
  manifestDirectory: string,
  declaration: Declaration,
  approval: TestStackConfig,
) {
  const { image: name, volumes, environment, ...settings } = declaration;
  if (!Object.hasOwn(approval.images, name))
    throw new Error('Compose image has no provider approval: ' + name);
  return {
    ...settings,
    image: approval.images[name]!,
    pull_policy: 'never',
    init: true,
    security_opt: ['no-new-privileges:true'],
    cap_drop: ['ALL'],
    environment:
      environment &&
      Object.fromEntries(Object.entries(environment).map(([key, value]) => [key, String(value)])),
    volumes: volumes?.map((volume) =>
      volume.type === 'bind'
        ? {
            ...volume,
            source: confinedPath(source, join(manifestDirectory, volume.source)),
            bind: { create_host_path: false },
          }
        : volume,
    ),
  };
}
