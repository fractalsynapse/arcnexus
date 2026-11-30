import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Context } from 'cordis';
import type { Client } from 'pg';
import { z } from 'zod';
import {
  githubAppStagingToken,
  protectedStagingRequest,
  StagingPublisher,
  type ProtectedStagingPublisher,
} from '../../../packages/collaboration/src/index.js';
import { claimStagingDispatch } from '../../../packages/coordination/src/index.js';
import { readSecret } from '../../../packages/foundation/src/secret-file.js';

export const protectedPublisherPath = '/internal/staging-publisher';

const positive = z.int().positive();
const config = z.strictObject({
  remote: z.string(),
  target: z.literal('staging'),
  publisherApp: positive,
  writerRuleset: positive,
  verificationRuleset: positive,
  otherRefsRuleset: positive,
  appKeyFile: z.string().min(1),
  rulesTokenFile: z.string().min(1),
  workerTokenFile: z.string().min(1),
});

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

/** Authenticate only trusted Host transports, independently of the operator login. */
export function stagingPublisherApi(secret: string, publish: ProtectedStagingPublisher) {
  const credential = digest('Bearer ' + secret);
  return async (request: Request) => {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (!timingSafeEqual(credential, digest(request.headers.get('authorization') ?? '')))
      return new Response(null, { status: 401 });
    try {
      const input = protectedStagingRequest.parse(await request.json());
      return Response.json(await publish(input, request.signal), {
        headers: { 'Cache-Control': 'no-store' },
      });
    } catch {
      return new Response(null, { status: 409 });
    }
  };
}

declare module 'cordis' {
  interface Context {
    stagingPublisherApi?: ReturnType<typeof stagingPublisherApi>;
  }
}

/** Mount the separately configured publisher only on the trusted API service. */
export function stagingPublisherPlugin(file: string, database: Client) {
  const { appKeyFile, rulesTokenFile, workerTokenFile, ...policy } = config.parse(
    JSON.parse(readFileSync(file, 'utf8')),
  );
  const publisher = new StagingPublisher(
    {
      ...policy,
      rulesToken: readSecret(rulesTokenFile),
      mergeToken: () =>
        githubAppStagingToken(policy.remote, {
          appId: String(policy.publisherApp),
          privateKey: readSecret(appKeyFile),
        }),
    },
    (input) => claimStagingDispatch(database, input),
  );
  return (context: Context) =>
    context.provide(
      'stagingPublisherApi',
      stagingPublisherApi(readSecret(workerTokenFile), publisher.publish.bind(publisher)),
    );
}
