import { gitPublicationResult } from '../../../packages/collaboration/src/index.js';
import { readSecret } from '../../../packages/foundation/src/secret-file.js';
import type { HostedStagingPublisher } from '../../../packages/delivery/src/index.js';

/** Bind the optional gateway to the exact Host receipt without giving the Host a merge key. */
export function hostedStagingPublisher(
  receipt: string,
  worker: string,
): HostedStagingPublisher | undefined {
  const endpoint = process.env.ARC_HOST_STAGING_PUBLISHER_URL;
  const file = process.env.ARC_HOST_STAGING_PUBLISHER_TOKEN_FILE;
  if (!endpoint && !file) return;
  if (!endpoint || !file) throw new Error('Hosted staging publisher binding is incomplete');
  const url = stagingEndpoint(endpoint);
  return async (candidate, signal) => {
    const response = await fetch(url, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + readSecret(file),
      },
      body: JSON.stringify({ ...candidate, receipt, worker }),
    });
    if (!response.ok) throw new Error('The staging publisher dispatch was not confirmed');
    return gitPublicationResult.parse(await response.json());
  };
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
    url.pathname !== '/internal/staging-publisher'
  )
    throw new Error('Invalid protected staging publisher URL');
  return url;
}
