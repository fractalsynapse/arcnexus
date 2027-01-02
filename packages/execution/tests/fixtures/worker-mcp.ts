import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Context } from 'cordis';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { nativeActivity } from '../../../architecture/tests/fixtures/activity.js';
import { shellPlugin } from '../../../shell/src/index.js';
import { servicePlugin } from '../../../service/src/index.js';
import { dataPlugin } from '../../../data/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { HostTask, claimedProjectTools } from '../../src/index.js';
import { ActivationTools } from '../../src/activation-tools.js';
import { taskCommands } from '../../src/task-commands.js';

export const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };
export const path = 'src/beta/fixture.txt';

function session(t: TestContext, capture: ReturnType<typeof nativeActivity>['authority']) {
  const storage = join(capture.source.root, '.git');
  const journal = new Coordination(storage).admit(
    capture.source.remote,
    'Exercise workflow commands',
  );
  assert('close' in journal);
  const task = new HostTask(
    {
      storage,
      common: storage,
      capture,
      executable: 'codex',
      base: 'staging',
      fresh: true,
      runtime: { image: 'fixture', base: 'fixture' },
    },
    journal.goal,
    journal,
  );
  task.worktree = capture.source.root;
  t.after(() => task.close());
  return task;
}

/** Use the production snapshot and command services for every request over the real transport. */
export async function workerMcp(
  t: TestContext,
  options: Parameters<typeof nativeActivity>[1],
  acceptance: { id: string; description: string }[] = [],
) {
  const selected = nativeActivity(t, options);
  return attachedWorker(
    t,
    session(t, selected.authority),
    selected.component,
    selected.activity,
    acceptance,
  );
}

/** Exercise the same MCP transport against an already admitted hosted receipt. */
export async function attachedWorker(
  t: TestContext,
  task: HostTask,
  component: string,
  activity: string,
  acceptance: { id: string; description: string }[],
) {
  const authority = task.capture;
  const worktree = task.worktree!;
  const grants = authority.inspect(component, activity).grants;
  const input = { worktree, acceptance, milestone: { id: 'current' } };
  const activate = () => new ActivationTools(task, { component, activity }, input, t.signal);
  const activation = activate();
  const prepare = () => taskCommands(task, task, grants, t.signal, { component, activity });
  const host = await claimedProjectTools(
    await parsers(),
    { authority, component, activity },
    {
      prepare,
      worktree,
      signal: t.signal,
      services: activation.commands(),
      scope: { principal: component, project: authority.source.remote },
      validate: async () => task.journal.assertWriter(),
    },
    () => {},
  );

  return { task, activation, activate, file: join(worktree, path), call: await connect(t, host) };
}

function caller(client: Client) {
  return async (command: string, fields?: object) => {
    const result = await shellCall(client, command, fields);
    const text = (result.content as { text: string }[])[1]!.text;
    if (result.isError) throw new Error(text);
    return JSON.parse(text) as { stdout: string; status: number };
  };
}

async function connect(t: TestContext, host: Awaited<ReturnType<typeof claimedProjectTools>>) {
  const client = new Client({ name: 'fixture', version: '1' });
  t.after(async () => {
    await client.close();
    await host.close();
  });
  await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
  return caller(client);
}

async function parsers() {
  const context = new Context();
  await context.use(shellPlugin);
  await context.use(servicePlugin);
  await context.use(dataPlugin(() => false));
  return context;
}

export function shellCall(client: Client, command: string, fields?: object) {
  const exec = fields
    ? command + " --stdin <<'JSON'\n" + JSON.stringify(fields) + '\nJSON'
    : command;
  return client.callTool({ name: 'shell', arguments: { action: 'bash', exec } });
}
