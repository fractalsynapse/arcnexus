import {
  gitPublicationResult,
  stagingPublisherPath,
  workCheckpointPath,
  type WorkCheckpointPublisher,
} from '../../../packages/collaboration/src/index.js';
import { readSecret } from '../../../packages/foundation/src/secret-file.js';
import type { HostedStagingPublisher } from '../../../packages/delivery/src/index.js';

/** Bind work and staging requests to the same active Host receipt and private gateway. */
export function hostedStagingPublisher(receipt: string, worker: string) {
  const endpoint = process.env.ARC_HOST_STAGING_PUBLISHER_URL;
  const file = process.env.ARC_HOST_STAGING_PUBLISHER_TOKEN_FILE;
  if (!endpoint && !file) return;
  if (!endpoint || !file) throw new Error('Hosted staging publisher binding is incomplete');
  const url = stagingEndpoint(endpoint);
  const post = (path: string, input: object, signal: AbortSignal) =>
    publisherRequest(new URL(path, url), file, { ...input, receipt, worker }, signal);
  const stage: HostedStagingPublisher = async (publication, signal) =>
    gitPublicationResult.parse(await post(stagingPublisherPath, publication, signal));
  const work: WorkCheckpointPublisher = async (input, signal) => {
    const response = (await post(workCheckpointPath, input, signal)) as { retained?: unknown };
    if (response?.retained !== input.checkpoint.head)
      throw new Error('The work checkpoint was not confirmed');
  };
  return { stage, work };
}

/** Keep the trusted worker token scoped to the configured endpoint. */
async function publisherRequest(url: URL, tokenFile: string, body: object, signal: AbortSignal) {
  const response = await fetch(url, {
    method: 'POST',
    signal,
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + readSecret(tokenFile),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw new Error(`The Git publisher returned HTTP ${response.status} for ${url.pathname}`);
  return response.json() as Promise<unknown>;
}

/** Keep a worker's transport authorization bound to the configured internal endpoint. */
function stagingEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    url.pathname !== stagingPublisherPath
  )
    throw new Error('Invalid protected staging publisher URL');
  return url;
}
