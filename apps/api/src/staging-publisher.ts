import { createHash, timingSafeEqual } from 'node:crypto';

export {
  stagingPublisherPath as protectedPublisherPath,
  workCheckpointPath,
} from '../../../packages/collaboration/src/index.js';

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

/** Enforce the same isolated transport credential for an internal publisher. */
export function authenticatedPublisher(
  secret: string,
  publish: (body: unknown, signal: AbortSignal) => Promise<unknown>,
  unavailable?: () => object,
) {
  const credential = digest('Bearer ' + secret);
  return async (request: Request) => {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (!timingSafeEqual(credential, digest(request.headers.get('authorization') ?? '')))
      return new Response(null, { status: 401 });
    try {
      return Response.json(await publish(await request.json(), request.signal), {
        headers: { 'Cache-Control': 'no-store' },
      });
    } catch {
      return unavailable
        ? Response.json(unavailable(), { headers: { 'Cache-Control': 'no-store' } })
        : new Response(null, { status: 409 });
    }
  };
}
