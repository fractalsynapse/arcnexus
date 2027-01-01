import {
  branchRetirementResult,
  gitPublicationResult,
  gitPublisherCompatibility,
  gitPublisherSchema,
  stagingPublisherPath,
  workCheckpointPath,
  type NativeGitHubMergeIntent,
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
  const retire: NonNullable<HostedStagingPublisher['retire']> = async (branch, signal) =>
    branchRetirementResult.parse(
      await post(stagingPublisherPath, { kind: 'retire-branch', branch }, signal),
    );
  const stage = Object.assign(
    async (publication: Parameters<HostedStagingPublisher>[0], signal: AbortSignal) =>
      gitPublicationResult.parse(await post(stagingPublisherPath, publication, signal)),
    { retire },
  ) as HostedStagingPublisher;
  const work: WorkCheckpointPublisher = async (input, signal) => {
    const response = (await post(workCheckpointPath, input, signal)) as { retained?: unknown };
    if (response?.retained !== input.checkpoint.head)
      throw new Error('The work checkpoint was not confirmed');
  };
  const verify = (remote: string, target: string | undefined) =>
    verifyPublisher(url, file, remote, target);
  const observe = async (publication: NativeGitHubMergeIntent, signal: AbortSignal) =>
    gitPublicationResult.parse(
      await post(stagingPublisherPath, { kind: 'observe-native-merge', publication }, signal),
    );
  return { verify, stage, work, observe };
}

/** Refuse an unverified gateway or mismatched binding before the Host can claim work. */
async function verifyPublisher(url: URL, tokenFile: string, remote: string, target?: string) {
  if (!target) throw new Error('The Host assignment has no staging target for the publisher');
  const response = await publisherRequest(url, tokenFile, {
    kind: 'publisher-compatibility',
  }).catch((cause: unknown) => {
    throw new Error('Git publisher compatibility preflight failed: ' + String(cause), { cause });
  });
  const verified = gitPublisherCompatibility.safeParse(response);
  if (!verified.success)
    throw new Error('The Git publisher did not confirm Host schema compatibility');
  if (verified.data.remote !== remote || verified.data.target !== target)
    throw new Error('The Git publisher is bound to a different repository or staging target');
  if (verified.data.schema !== gitPublisherSchema())
    throw new Error('The Host and API Git publisher schemas differ');
  return verified.data.merge;
}

/** Keep the trusted worker token scoped to the configured endpoint. */
async function publisherRequest(url: URL, tokenFile: string, body: object, signal?: AbortSignal) {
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
