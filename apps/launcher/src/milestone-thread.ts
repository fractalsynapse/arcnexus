import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  appServerThreadIdentity,
  type appServerThreadParameters,
  type AppServerConnection,
} from '../../../packages/execution/src/app-server.js';
import { textDigest } from '../../../packages/foundation/src/index.js';

export interface ThreadLineage {
  home: string;
  request: string;
  remote: string;
}
export const continuity = z.strictObject({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  expected: z.string().min(1).optional(),
});
type Binding = ReturnType<typeof appServerThreadParameters>;
const pin = z.strictObject({ id: z.string().min(1), account: z.string(), key: z.string() });
const durable = z.object({
  thread: z.object({
    id: z.string().min(1),
    ephemeral: z.literal(false),
    status: z.object({ type: z.literal('idle') }),
  }),
});
const account = z.object({
  account: z.object({
    type: z.literal('chatgpt'),
    email: z.string().min(1),
    workspaceName: z.string().nullish(),
  }),
});

// The exclusive account lock encloses all workers sharing this native process.
const active = new Set<string>();

/** Reserve one native binding through terminal unsubscribe, including interrupted workers. */
export async function milestoneThread(
  server: AppServerConnection,
  binding: Binding,
  lineage: ThreadLineage | undefined,
  input: z.output<typeof continuity>,
) {
  if (!lineage) throw Error('No managed account for milestone continuity');
  const { home, remote, request } = lineage;
  const key = textDigest(JSON.stringify([remote, request, input.key]));
  const directory = join(home, 'arcnexus-conversations');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, key);
  if (active.has(file)) throw Error('Milestone thread already active');
  active.add(file);
  const release = () => active.delete(file);
  try {
    const identity = await accountIdentity(server);
    const result = existsSync(file)
      ? await resume(server, binding, file, identity, key, input.expected)
      : await create(server, binding, file, identity, key, input.expected);
    await confirmWorkspace(server, result.thread.id, binding);
    return { result, release };
  } catch (error) {
    release();
    throw error;
  }
}

async function accountIdentity(server: AppServerConnection) {
  const result = account.safeParse(await server.request('account/read', { refreshToken: false }));
  if (!result.success) throw Error('No verifiable managed account for milestone continuity');
  return textDigest(JSON.stringify(result.data.account));
}

/** A crash before the atomic rename leaves an explicit hold, never a second creation. */
async function create(
  server: AppServerConnection,
  binding: Binding,
  file: string,
  account: string,
  key: string,
  expected?: string,
) {
  const pending = file + '.pending';
  if (expected || existsSync(pending))
    throw Error('Missing or uncertain original milestone thread');
  writeFileSync(pending, '', { flag: 'wx', mode: 0o600 });
  const started = await server.request('thread/start', { ...binding, ephemeral: false });
  const {
    thread: { id },
  } = durable.parse(started);
  // Materialize the native rollout even if the worker dies before its first inference.
  await server.request('thread/name/set', { threadId: id, name: 'ArcNexus ' + key });
  writeFileSync(pending, JSON.stringify({ account, key, id }), { flush: true });
  renameSync(pending, file);
  return appServerThreadIdentity.parse(started);
}

/** Never accept a caller-provided path, provider history or alternate native ID. */
async function resume(
  server: AppServerConnection,
  binding: Binding,
  file: string,
  account: string,
  key: string,
  expected?: string,
) {
  const prior = pin.parse(JSON.parse(readFileSync(file, 'utf8')));
  if (prior.key !== key || prior.account !== account || (expected && expected !== prior.id))
    throw Error('Milestone thread identity changed');
  const { cwd, model, approvalPolicy, permissions, config } = binding;
  const restored = await server.request('thread/resume', {
    threadId: prior.id,
    excludeTurns: true,
    cwd,
    model,
    approvalPolicy,
    permissions,
    config,
  });
  if (durable.parse(restored).thread.id !== prior.id)
    throw Error('App Server returned a different milestone thread');
  return appServerThreadIdentity.parse(restored);
}

async function confirmWorkspace(
  server: AppServerConnection,
  threadId: string,
  { cwd, environments }: Binding,
) {
  try {
    await server.request('thread/settings/update', { threadId, cwd, environments });
    const result = await server.request('thread/read', { threadId, includeTurns: false });
    if (durable.parse(result).thread.id !== threadId)
      throw Error('Managed thread changed during binding');
    const environment = z.object({
      environmentId: z.literal(environments[0]!.environmentId),
      cwd: z.literal(cwd),
      runtimeWorkspaceRoots: z.tuple([z.literal(cwd)]),
    });
    z.object({ thread: z.object({ environments: z.tuple([environment]) }) }).parse(result);
  } catch (error) {
    await server.request('thread/unsubscribe', { threadId }).catch(() => {});
    throw error;
  }
}
