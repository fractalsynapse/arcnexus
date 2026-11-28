import { platformEndpoint as endpoint } from '../../../packages/foundation/src/index.js';
import { request as http, type IncomingMessage } from 'node:http';
import { request as https } from 'node:https';
import { Readable } from 'node:stream';
import {
  acceptsServerEvents,
  eventTrace,
  eventTraceHeader,
} from '../../../packages/foundation/src/server-event-log.js';
export { endpoint };
import { providerIdentitySchema, providerSchema } from '../../../packages/capacity/src/index.js';
import type { z } from 'zod';

export type Identity = z.output<typeof providerIdentitySchema>;

/** Confirm that both configured endpoints lead to the expected gateway. */
export async function doctor(api: string, mcp: string) {
  const [apiReady, mcpReady] = await Promise.all([health(api, 'api'), health(mcp, 'mcp')]);
  return { api: apiReady, mcp: mcpReady };
}

async function health(url: string, service: string) {
  try {
    const response = await fetch(endpoint(url) + '/health', { redirect: 'error' });
    return response.status === 204 && response.headers.get('X-ArcNexus-Service') === service;
  } catch {
    return false;
  }
}

/** Exchange the setup code for a credential that can only start work after admission. */
export async function enroll(api: string, code: string, name: string, platform: string) {
  const result = await fetch(endpoint(api) + '/capacity-providers/enrollment', {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name, platform }),
  });
  if (!result.ok) throw new Error('Launcher registration unavailable');
  return providerIdentitySchema.parse(await result.json());
}

/** Recheck the provisioned identity without disclosing the local secret. */
export async function status(api: string, identity: Identity) {
  const result = await fetch(endpoint(api) + '/capacity-providers/' + identity.id + '/status', {
    redirect: 'error',
    headers: { authorization: 'Bearer ' + identity.token },
  });
  if (!result.ok) throw new Error('Launcher authorization unavailable');
  return providerSchema.parse(await result.json());
}

/** Open the authenticated outbound connection for an admitted launcher. */
export async function connect(api: string, identity: Identity, signal?: AbortSignal) {
  const target = new URL(endpoint(api) + '/capacity-providers/' + identity.id + '/connection');
  const trace = eventTrace('launcher', target.pathname);
  const send = target.protocol === 'https:' ? https : http;
  const headers = {
    authorization: 'Bearer ' + identity.token,
    accept: 'text/event-stream',
    [eventTraceHeader]: trace.id,
  };
  return new Promise<ReadableStream<Uint8Array<ArrayBuffer>>>((resolve, reject) => {
    const request = send(target, { signal, headers }, (response) => {
      try {
        resolve(assignmentBody(response, trace, signal));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', (error) => {
      trace.record(signal?.aborted ? 'cancelled' : 'request-error', error);
      reject(error);
    });
    request.setSocketKeepAlive(true);
    request.end();
  });
}

function assignmentBody(
  response: IncomingMessage,
  trace: ReturnType<typeof eventTrace>,
  signal?: AbortSignal,
) {
  if (response.statusCode !== 200 || !acceptsServerEvents(response.headers['content-type'])) {
    trace.record('rejected', undefined, response.statusCode);
    response.destroy();
    throw new Error(
      response.statusCode === 200
        ? 'Launcher response is not an assignment stream'
        : 'Launcher connection not admitted',
    );
  }
  trace.record('opened');
  response.on('end', () => trace.record('ended'));
  response.on('error', (error) =>
    trace.record(signal?.aborted ? 'cancelled' : 'read-error', error),
  );
  return Readable.toWeb(response) as ReadableStream<Uint8Array<ArrayBuffer>>;
}
