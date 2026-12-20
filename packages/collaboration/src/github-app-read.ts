import { createAppAuth } from '@octokit/auth-app';
import { z } from 'zod';
import { githubReadHeaders, githubRepository } from './repository-read.js';

interface AppBinding {
  appId: string;
  privateKey: string;
  request?: typeof fetch;
}

const installation = z.object({
  id: z.int().positive(),
  app_id: z.int().positive().optional(),
  app_slug: z.string().min(1).optional(),
});
const accessToken = z.object({ token: z.string().min(1), expires_at: z.string().optional() });
type Permissions = Record<string, 'read' | 'write'>;
type Credential = (remote: string) => Promise<string>;
const publications = new WeakMap<
  Credential,
  () => Pick<z.output<typeof installation>, 'app_id' | 'app_slug'> | undefined
>();

/** Recognize the trusted Contents-write binding when GitHub omits App viewer permissions. */
export function isPublicationBinding(value?: Credential) {
  return value !== undefined && publications.has(value);
}

/** Identify App-authored effects using metadata from its verified repository installation. */
export function publicationAppIdentity(credential?: Credential) {
  const identity = credential && publications.get(credential)?.();
  if (!identity?.app_id || !identity.app_slug)
    throw new Error('Review documentation requires a verified GitHub App identity');
  return { id: identity.app_id, actor: identity.app_slug + '[bot]' };
}

/** Resolve the exact repository's installation and request only its read access. */
export async function githubAppReadToken(remote: string, binding: AppBinding) {
  return (await installationToken(remote, binding, { contents: 'read' })).token;
}

/** Keep a repository's publication token inside its trusted Host adapter. */
export function githubAppPublication(remote: string, binding: AppBinding) {
  let credential: Awaited<ReturnType<typeof installationToken>> | undefined;
  const publish = async (requested: string) => {
    if (requested !== remote) throw new Error('The GitHub App is bound to another repository');
    if (!credential?.expires_at || Date.parse(credential.expires_at) <= Date.now()) {
      credential = await installationToken(remote, binding, {
        contents: 'write',
        issues: 'write',
        pull_requests: 'write',
        checks: 'read',
        statuses: 'read',
        actions: 'read',
        workflows: 'write',
      });
    }
    return credential.token;
  };
  publications.set(publish, () => credential?.installation);
  return publish;
}

/** Mint repository-scoped Contents access for the trusted Git ref publisher. */
export async function githubAppContentsWriteToken(remote: string, binding: AppBinding) {
  return (await installationToken(remote, binding, { contents: 'write' })).token;
}

/** Scope native merge writes and review reads to one verified App installation. */
export async function githubAppNativeMergeCredential(remote: string, binding: AppBinding) {
  const { token, installation } = await installationToken(remote, binding, {
    contents: 'write',
    pull_requests: 'read',
  });
  if (!installation.app_slug || String(installation.app_id) !== binding.appId)
    throw new Error('The native merge App identity could not be confirmed');
  return { token, actor: installation.app_slug + '[bot]' };
}

async function installationToken(remote: string, binding: AppBinding, permissions: Permissions) {
  const target = githubRepository(remote);
  if (!target) throw new Error('Invalid GitHub repository binding');
  const [, owner, repository] = target;
  const auth = createAppAuth({ appId: binding.appId, privateKey: binding.privateKey });
  const { token: jwt } = await auth({ type: 'app' });
  const request = binding.request ?? fetch;
  const installed = await readInstallation(request, jwt, owner!, repository!);
  const response = await request(
    'https://api.github.com/app/installations/' + installed.id + '/access_tokens',
    {
      method: 'POST',
      redirect: 'error',
      headers: { ...githubReadHeaders(jwt), 'content-type': 'application/json' },
      body: JSON.stringify({ repositories: [repository], permissions }),
    },
  );
  if (!response.ok)
    throw new Error('The GitHub App could not authorize the requested repository access');
  return { ...accessToken.parse(await response.json()), installation: installed };
}

/** Observe the exact repository installation using the App's own authentication. */
async function readInstallation(
  request: typeof fetch,
  jwt: string,
  owner: string,
  repository: string,
) {
  const access = await request(
    'https://api.github.com/repos/' + owner + '/' + repository + '/installation',
    { method: 'GET', headers: githubReadHeaders(jwt), redirect: 'error' },
  );
  if (!access.ok) throw new Error('The GitHub App has no access to this repository');
  return installation.parse(await access.json());
}
