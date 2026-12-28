import { z } from 'zod';
import { imageDigest, stackServiceName } from '../../../packages/foundation/src/runtime-image.js';

/** Only the trusted worker configuration selects published TCP targets and the pinned relay. */
export const loopback = z.strictObject({
  image: imageDigest,
  targets: z.record(stackServiceName, z.array(z.int().positive()).nonempty()),
});
type Publication = z.output<typeof loopback>;
type Services = Record<string, { networks?: string[] }>;
const gateway = 'arc-loopback';
const prefix = gateway + '-';

function routes(approved: Publication, name: string) {
  if (!Object.hasOwn(approved.targets, name)) return [];
  const targets = approved.targets[name]!;
  if (new Set(targets).size !== targets.length) throw Error('Duplicate development port');
  return targets.map((target) => ({ target, relay: prefix + name + '-' + target }));
}

/** Keep private application containers off the bridge Docker needs to publish a port. */
export function loopbackServices(
  services: Services,
  networks: Record<string, unknown>,
  approved?: Publication,
) {
  if (!approved) return { services, networks };
  reserveGateway(services, networks);
  const rendered: Record<string, unknown> = { ...services };
  for (const name of Object.keys(approved.targets)) {
    const service = services[name];
    if (
      !Object.hasOwn(services, name) ||
      !service ||
      (service.networks && !service.networks.includes('default'))
    )
      throw Error('Missing private service: ' + name);
    const alias = prefix + name + '.invalid';
    const attached = Object.fromEntries(
      (service.networks ?? ['default']).map((key) => [
        key,
        key === 'default' ? { aliases: [alias] } : {},
      ]),
    );
    rendered[name] = { ...service, networks: attached };
    for (const { target, relay } of routes(approved, name)) {
      rendered[relay] = forward(approved.image, alias, target);
    }
  }
  return { services: rendered, networks: { ...networks, [gateway]: {} } };
}

function forward(image: string, alias: string, target: number) {
  return {
    image,
    pull_policy: 'never',
    user: 'nobody',
    read_only: true,
    cap_drop: ['ALL'],
    security_opt: ['no-new-privileges:true'],
    networks: ['default', gateway],
    command: ['TCP4-LISTEN:' + target + ',fork,reuseaddr', 'TCP4:' + alias + ':' + target],
    ports: [{ host_ip: '127.0.0.1', target, protocol: 'tcp' }],
  };
}

/** Never report a configured port as live until Docker confirms its current mapping. */
export async function publishedPorts(
  approved: Publication | undefined,
  service: string,
  lookup: (args: string[]) => Promise<{ status: number; output: string }>,
) {
  if (!approved) return [];
  return Promise.all(
    routes(approved, service).map(async ({ target, relay }) => {
      const { status, output } = await lookup(['port', relay, String(target)]);
      const match = /^127\.0\.0\.1:(\d+)$/.exec(output.trim());
      if (status !== 0 || !match)
        throw Error('Unconfirmed loopback endpoint for ' + service + ' ' + target);
      return { host: '127.0.0.1', port: Number(match[1]), target };
    }),
  );
}

function reserveGateway(services: Services, networks: Record<string, unknown>) {
  if (
    Object.hasOwn(networks, gateway) ||
    Object.entries(services).some(
      ([key, entry]) => key.startsWith(prefix) || entry.networks?.includes(gateway),
    )
  )
    throw Error('Reserved development gateway');
}
