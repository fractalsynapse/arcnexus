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
  permissions: z.object({ administration: z.string().optional() }).optional(),
});
const accessToken = z.object({ token: z.string().min(1), expires_at: z.string().optional() });
type Permissions = Record<string, 'read' | 'write'>;
const publications = new WeakSet<(remote: string) => Promise<string>>();

/** Recognize the trusted Contents-write binding when GitHub omits App viewer permissions. */
export function isPublicationBinding(value?: (remote: string) => Promise<string>) {
  return value !== undefined && publications.has(value);
}

/** Resolve the exact repository's installation and request only its read access. */
export async function githubAppReadToken(remote: string, binding: AppBinding) {
  return (await installationToken(remote, binding, { contents: 'read' })).token;
}

/** Keep a repository's publication token inside its trusted Host adapter. */
export function githubAppPublication(remote: string, binding: AppBinding) {
  let credential: z.output<typeof accessToken> | undefined;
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
  publications.add(publish);
  return publish;
}

const stagingPermissions = {
  rules: { administration: 'write' },
  merge: { contents: 'write', pull_requests: 'read' },
} satisfies Record<string, Permissions>;

/** Mint a purpose-scoped token from the exact staging publisher installation. */
export async function githubAppStagingToken(
  remote: string,
  binding: AppBinding,
  purpose: keyof typeof stagingPermissions = 'merge',
) {
  return (await installationToken(remote, binding, stagingPermissions[purpose], true)).token;
}

async function installationToken(
  remote: string,
  binding: AppBinding,
  permissions: Permissions,
  verifyApp = false,
) {
  const target = githubRepository(remote);
  if (!target) throw new Error('Invalid GitHub repository binding');
  const [, owner, repository] = target;
  const auth = createAppAuth({ appId: binding.appId, privateKey: binding.privateKey });
  const { token: jwt } = await auth({ type: 'app' });
  const request = binding.request ?? fetch;
  const installed = await readInstallation(request, jwt, owner!, repository!);
  if (verifyApp) verifyPublisherAccess(installed, binding.appId, permissions.administration);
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
  return accessToken.parse(await response.json());
}

/** Hold publication when the named App lacks its approved rules authority. */
function verifyPublisherAccess(
  installed: z.output<typeof installation>,
  appId: string,
  administration?: Permissions[string],
) {
  if (installed.app_id !== Number(appId))
    throw new Error('The GitHub installation does not attest the staging publisher App');
  if (administration === 'write' && installed.permissions?.administration !== administration)
    throw new Error(
      'Approve repository Administration read and write for the staging publisher App',
    );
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
