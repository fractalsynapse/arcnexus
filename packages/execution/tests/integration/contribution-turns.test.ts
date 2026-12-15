import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { text } from 'node:stream/consumers';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { AppServerHarness, managedToolPath } from '../../src/app-server.js';
import { withResponseCorrections, withStewardContribution } from '../../src/index.js';
import { InspectionServer } from '../fixtures/inspection-server.js';
import { InspectionFixture } from '../fixtures/inspection.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

function invoke(directory: string, url: string, name: string, args: object = {}) {
  const path = new URL(url).pathname;
  const socketPath = managedToolPath(directory, path);
  const headers = {
    host: '127.0.0.1',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  const params = { name, arguments: args };
  return new Promise<{ isError?: boolean; content: { text: string }[] }>((resolve, reject) => {
    const rpc = request({ socketPath, path, method: 'POST', headers }, (response) => {
      text(response)
        .then((body) => {
          assert.equal(response.headers.connection, 'close');
          resolve(JSON.parse(body).result);
        })
        .catch(reject);
    });
    rpc.on('error', reject);
    rpc.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }));
  });
}

test('EX-16: managed transitions revoke earlier tools and restart restores a complete prompt', async (t) => {
  const { server, catalogs, fixture, task } = await managedFixture(t);
  const milestone = { id: 'one', owner: 'work' };
  const signal = new AbortController().signal;
  const input = {
    milestone,
    acceptance: [],
    assignment: { stable: 'original marker', change: 'old' },
    evidence: ['first receipt'],
  };
  const run = (activity: string) => {
    const selection = { component: 'work', activity };
    return withResponseCorrections(
      () => task.activate(fixture.agent, selection, input, signal),
      milestone,
    );
  };
  const interrupted = withStewardContribution(milestone, async () => {
    await run('testing');
    input.assignment.change = 'updated marker';
    input.evidence.push('new receipt');
    await run('documentation');
    await run('empty-web');
    throw new Error('simulated worker exit');
  });
  await assert.rejects(interrupted, /simulated worker exit/);
  await withStewardContribution(milestone, () => run('documentation'));
  assertTransitions(server, catalogs);
});

async function managedFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'arc-turns-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const catalogs: string[] = [];
  const server = new InspectionServer(async (url) => {
    const listing = await invoke(directory, url, 'activity-tools');
    catalogs.push(listing.content[0]!.text);
    if (catalogs.length === 2) await assertChangedGrants(directory, url);
  });
  const fixture = new InspectionFixture(t, new AppServerHarness(server, 'worker', directory));
  const task = await fixture.open(t);
  return { server, catalogs, fixture, task };
}

async function assertChangedGrants(directory: string, url: string) {
  const call = (name: string) =>
    invoke(directory, url, 'activity-call', { name, arguments: { path: '.' } });
  const previous = await call('owned-edit');
  assert.equal(previous.isError, true);
  assert.match(previous.content[0]!.text, /not mapped/);
  assert.ok(!(await call('inspect-list')).isError);
}

function assertTransitions(server: InspectionServer, catalogs: string[]) {
  assert.match(catalogs[0]!, /owned-edit/);
  assert.doesNotMatch(catalogs[1]!, /owned-edit/);
  assert.match(catalogs[1]!, /inspect-list/);
  const turns = server.calls
    .filter((c) => c.method === 'turn/start')
    .map((c) => c.params.input[0].text);
  assert.equal(server.calls.filter((c) => c.method === 'thread/start').length, 3);
  assert.equal(server.calls.filter((c) => c.method === 'thread/unsubscribe').length, 3);
  assert.equal(turns.length, 4);
  assert.match(turns[0], /## Component index/);
  assert.match(turns[1], /Selected work\/documentation/);
  assert.match(turns[0], /original marker/);
  assert.doesNotMatch(turns[1], /original marker|first receipt/);
  assert.match(turns[1], /updated marker/);
  assert.match(turns[1], /new receipt/);
  assert.match(turns[3], /original marker/);
  assert.doesNotMatch(turns[1], /## Component index|owned-edit/);
  assert.match(turns[2], /## Component index/);
  assert.match(turns[3], /## Component index/);
}

test('a refused turn cannot establish a shared context baseline', async (t) => {
  const { server, fixture, task } = await managedFixture(t);
  const normal = server.request.bind(server);
  let refuse = true;
  server.request = async (method, params) => {
    if (method === 'turn/start' && refuse) {
      refuse = false;
      throw new Error('turn not accepted');
    }
    return normal(method, params);
  };
  const milestone = { id: 'unconfirmed', owner: 'work' };
  const data = { milestone, acceptance: [], assignment: {}, evidence: [] };
  const run = (activity: string) =>
    task.activate(
      fixture.agent,
      { component: 'work', activity },
      data,
      new AbortController().signal,
    );
  await withStewardContribution(milestone, async () => {
    await assert.rejects(run('testing'), /turn not accepted/);
    await run('documentation');
  });
  const accepted = server.calls.find((call) => call.method === 'turn/start');
  assert.match(accepted!.params.input[0].text, /## Component index/);
});
