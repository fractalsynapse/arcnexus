import type { Context } from 'cordis';
import { parserEndpoint } from '../../foundation/src/index.js';
import { z } from 'zod';

const inspect = z.enum(['ps', 'logs', 'health', 'endpoint']);
const change = z.enum(['restart', 'rebuild']);
import { rights, type ServiceGrants } from './browser.js';
export type Operation =
  | { action: z.infer<typeof inspect>; services: string[] }
  | { action: z.infer<typeof change>; service: string }
  | { action: 'exec'; service: string; executable: string; args: string[] };
export type Broker = (request: Operation) => Promise<unknown>;

function command(source: string, services: ServiceGrants): Operation {
  if (/[\r\n]/.test(source)) throw Error('Expected a single Docker operation');
  const [action, name, ...rest] = source.trim().split(/[ \t]+/);
  if (name && !Object.hasOwn(services, name)) throw Error('Service unavailable: ' + name);
  const observation = inspect.safeParse(action);
  if (observation.success && !rest.length)
    return { action: observation.data, services: name ? [name] : Object.keys(services) };
  if (name && services[name] !== null) {
    const operation = change.safeParse(action);
    if (operation.success && !rest.length) return { action: operation.data, service: name };
    if (action === 'exec' && services[name]!.includes(rest.join(' '))) {
      const [executable, ...args] = rest;
      return { action, service: name, executable: executable!, args };
    }
  }
  throw Error('Expected a listed service operation or exact diagnostic. See action index.');
}

/** Freeze the caller's grants without allowing a model to bind or select a provider. */
function bind(grants?: ServiceGrants, broker?: Broker) {
  const services = rights.parse(grants ?? {});
  if (!broker || !Object.keys(services).length) return parserEndpoint({ services: {} }, new Map());
  const operations = [
    'ps [service]',
    'logs [service]',
    'health [service]',
    'endpoint [service]',
    ...(Object.values(services).some((s) => s !== null)
      ? ['restart service', 'rebuild service']
      : []),
    ...(Object.values(services).some((s) => s?.length) ? ['exec service <listed diagnostic>'] : []),
  ];
  return parserEndpoint(
    { services, operations },
    new Map([['docker', async (source) => broker(command(source, services))]]),
  );
}

declare module 'cordis' {
  interface Context {
    service: { bind: typeof bind };
  }
}
export const servicePlugin = {
  apply(ctx: Context) {
    ctx.provide('service', { bind });
  },
};
