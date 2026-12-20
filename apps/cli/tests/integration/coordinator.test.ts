import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { projectFixture } from '../fixtures/project.js';

export const suite = { owner: 'cli-app', level: 'integration', tags: ['regression'] } as const;
const remote = 'https://github.com/example/coordinated.git';
const revision = 'a'.repeat(40);
const token = 'coordinator-fixture';
const cli = fileURLToPath(new URL('../../src/index.js', import.meta.url));
const execute = promisify(execFile);

test('ordinary CLI run uses the selected receipt coordinator with the exact checkout identity', async (t) => {
  const fixture = await coordinator(t, remote);
  const result = await execute(
    process.execPath,
    [cli, 'task', 'run', 'Standalone goal', '--json'],
    {
      cwd: fixture.root,
      env: fixture.environment,
    },
  );
  const values = result.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(values.at(-1)?.type, 'result');
  assert.equal(values.at(-1)?.outcome.commit, revision);
  assert.deepEqual(fixture.calls, ['read project', 'submit receipt', 'follow receipt']);
});

test('ordinary CLI refuses to publish when the coordinator selects another repository', async (t) => {
  const fixture = await coordinator(t, 'https://github.com/example/another.git');
  await assert.rejects(
    execute(process.execPath, [cli, 'task', 'run', 'Standalone goal'], {
      cwd: fixture.root,
      env: fixture.environment,
    }),
    /differs from this checkout/,
  );
  assert.deepEqual(fixture.calls, ['read project']);
});

async function coordinator(t: TestContext, selected: string) {
  const root = projectFixture(remote);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, '.git', 'operator-token');
  writeFileSync(file, token, { mode: 0o600 });
  const calls: string[] = [];
  const id = randomUUID();
  const binding = { id, remote: selected, revision };
  const handler = new CoordinatorFixture(binding, calls);
  const server = createServer((request, response) => {
    void handler.serve(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address();
  assert(address && typeof address !== 'string');
  const environment = {
    ...process.env,
    ARC_CLI_COORDINATOR: 'platform',
    ARC_API_URL: 'http://127.0.0.1:' + address.port,
    ARC_PROJECT_ID: id,
    ARC_OPERATOR_TOKEN_FILE: file,
  };
  return { root, calls, environment };
}

/** Model only the public project and command endpoints spoken by a hosted CLI. */
class CoordinatorFixture {
  private receipt?: { id: string; request: unknown };

  /** Expose one selected repository and a single durable receipt. */
  constructor(
    private readonly project: { id: string; remote: string; revision: string },
    private readonly calls: string[],
  ) {}

  /** Preserve the submission identity when replaying the next server-sent event. */
  async serve(request: IncomingMessage, response: ServerResponse) {
    assert.equal(request.headers.authorization, 'Bearer ' + token);
    const path = '/projects/' + this.project.id;
    if (request.url === path && request.method === 'GET') {
      this.calls.push('read project');
      return response.end(JSON.stringify(this.project));
    }
    if (request.url === path + '/commands' && request.method === 'POST') {
      this.calls.push('submit receipt');
      const pieces: Buffer[] = [];
      for await (const chunk of request) pieces.push(chunk);
      this.receipt = JSON.parse(Buffer.concat(pieces).toString());
      assert.deepEqual(this.receipt?.request, { command: 'task_run', goal: 'Standalone goal' });
      return response.end(JSON.stringify(this.observation('queued', null)));
    }
    assert.equal(request.url, path + '/commands/' + this.receipt?.id);
    assert.equal(request.headers.accept, 'text/event-stream');
    this.calls.push('follow receipt');
    response.setHeader('content-type', 'text/event-stream');
    const merged = this.observation('finished', { kind: 'merged', commit: revision, evidence: [] });
    return response.end('event: receipt\ndata: ' + JSON.stringify(merged) + '\n\n');
  }

  /** Use the same expected receipt shape as the production Commands service. */
  private observation(state: string, outcome: unknown) {
    return { ...this.receipt, revision, state, outcome, execution: null, gate: null };
  }
}
