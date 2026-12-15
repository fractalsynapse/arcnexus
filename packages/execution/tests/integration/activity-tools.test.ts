import { operationTool } from '../../../architecture/src/index.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import test from 'node:test';
import type { AgentInspection } from '../../../architecture/src/index.js';
import { ActivationTools } from '../../src/activation-tools.js';
import type { HostTask } from '../../src/index.js';
import { LocalMcp } from '../../src/mcp.js';
import { inboxIdentity } from '../../src/research.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

type Binding = AgentInspection['request']['options']['tools'][number];

/** Test the wire boundary and refusal evidence with one captured, single-path operation. */
class ToolBoundary {
  private readonly calls: string[] = [];
  private readonly refusals: string[] = [];
  private readonly binding: Binding = {
    name: 'read-file',
    handler: 'read',
    description: 'Read a fixture',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
      additionalProperties: false,
    },
  };

  /** Check the exact tool list, one valid call and refusals before invocation. */
  async run() {
    const host = new LocalMcp(
      [this.binding],
      async (_tool, args) => {
        this.calls.push(String(args.path));
        return { path: args.path, sha256: 'fixture', text: 'fixture' };
      },
      (_name, error) => {
        if (error) this.refusals.push(error);
      },
    );
    const client = new Client({ name: 'fixture', version: '1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
      await this.verifyCalls(client);
    } finally {
      await client.close();
      await host.close();
    }
  }

  /** Compare operation requests with the exact invocations and refusals. */
  private async verifyCalls(client: Client) {
    assert.deepEqual(
      (await client.listTools()).tools.map(({ name }) => name),
      ['read-file'],
    );
    const allowed = await client.callTool({ name: 'read-file', arguments: { path: 'one' } });
    assert(!allowed.isError);
    const forbidden = await client.callTool({ name: 'shell', arguments: { command: 'pwd' } });
    assert(forbidden.isError);
    const batch = await client.callTool({
      name: 'read-file',
      arguments: { path: 'one', paths: ['two'] },
    });
    assert(batch.isError);
    assert.deepEqual(this.calls, ['one']);
    assert.match(this.refusals[0] ?? '', /not mapped/);
    assert.equal(this.refusals.length, 2);
  }
}

test('local MCP exposes only the captured operation and refuses alternate actions', () =>
  new ToolBoundary().run());

/** Model a completed host operation so transport tests can assert its exact receipt. */
function testingTask(events: unknown[], capture: unknown = testingCapture) {
  return {
    taskID: 'fixture',
    capture,
    worktree: '.',
    observations: () => events,
    history: () => events,
    note: (event: unknown) => events.push(event),
    check: async (id: string, _signal: AbortSignal, scope: unknown) => {
      const check = {
        id,
        status: 37,
        log: 'fixture.log',
        command: 'fixture',
        args: [],
        cwd: '.',
        durationMs: 0,
      };
      events.push({ check, scope });
      return check;
    },
  } as unknown as HostTask;
}

const testingCapture = {
  source: { revision: 'staging' },
  project: {},
  components: { fixture: { activities: { testing: { operations: ['owner-tests'] } } } },
};

/** Open one native testing activation without invoking external services. */
function testingActivation(retainedRequest?: Record<string, unknown>) {
  const selection = { component: 'fixture', activity: 'testing' };
  const input = {
    goal: 'Verify a checkpoint',
    assignment: {},
    milestone: { id: 'current' },
    acceptance: [{ id: 'accepted-check', description: 'Exercise the accepted check' }],
    worktree: '.',
  };
  const events: unknown[] = [];
  const task = testingTask(events);
  if (retainedRequest)
    events.push({
      projectRequest: {
        scope: inboxIdentity(task, selection, input),
        ...retainedRequest,
      },
    });
  return new ActivationTools(task, selection, input, new AbortController().signal);
}

const checkBinding: Binding = {
  name: 'owner-tests',
  handler: 'check',
  description: 'Fixture check',
  inputSchema: {
    type: 'object',
    properties: { expected: { type: 'string', enum: ['pass', 'fail'] } },
    required: ['expected'],
    additionalProperties: false,
  },
};

test('MCP returns the completed host check before the caller continues', async () => {
  const activation = testingActivation();
  const host = new LocalMcp(
    [checkBinding],
    (tool, args) => activation.invoke(tool, args),
    () => {},
  );
  const client = new Client({ name: 'fixture', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
    const reply = await client.callTool({ name: 'owner-tests', arguments: { expected: 'pass' } });
    assert(!reply.isError);
    assert(Array.isArray(reply.content));
    const observed = JSON.parse(reply.content[0].text);
    assert.equal(observed.status, 37);
    assert.equal(observed.log, 'fixture.log');
    assert.deepEqual(activation.finish({ kind: 'completed' }), {
      kind: 'completed',
      edits: [],
      checks: [],
    });
    assert.deepEqual(activation.finish({ kind: 'blocked', reason: 'Exact caller finding' }), {
      kind: 'blocked',
      reason: 'Exact caller finding',
    });
  } finally {
    await client.close();
    await host.close();
  }
});

test('native replies cannot request raw checks after an observed MCP operation', async () => {
  const activation = testingActivation();
  await activation.invoke(checkBinding, { expected: 'pass' });
  for (const checks of ['Run owner-tests.', [{ id: 'unmapped', expected: 'pass' }]]) {
    assert.throws(() => activation.finish({ kind: 'completed', checks }), /Use mapped MCP tools/);
  }
});

test('a caller cannot change the expectation of its unresolved operation', async () => {
  const activation = testingActivation();
  await activation.invoke(checkBinding, { expected: 'pass' });
  await assert.rejects(
    activation.invoke(checkBinding, { expected: 'fail' }),
    /Cannot change the required recheck for owner-tests: expected pass/,
  );
});

test('a self-linked supplier request leaves the steward active for a different contribution', async () => {
  const activation = testingActivation();
  const tool = { name: 'request-supplier', handler: 'supplier' } as const;
  const request = { owner: 'fixture', milestone: 'current', reason: 'Need a contribution' };
  await assert.rejects(activation.invoke(tool, request), /current.*continue this activity/i);
  assert(!activation.requestedHandoff);
  const distinct = { ...request, milestone: 'distinct' };
  await activation.invoke(tool, distinct);
  assert.deepEqual(activation.finish({}), { kind: 'supplier', ...distinct });
});

test('restart leaves a formerly acknowledged self-link in the journal and resumes the activity', () => {
  const activation = testingActivation({
    kind: 'supplier',
    owner: 'fixture',
    milestone: 'current',
    reason: 'Previously acknowledged self-link',
  });
  assert(!activation.requestedHandoff);
  assert.deepEqual(activation.finish({ kind: 'completed' }), {
    kind: 'completed',
    edits: [],
    checks: [],
  });
});

for (const actor of ['director', 'verifier'] as const) {
  test(`the bound ${actor} can call a confined check but cannot edit or weaken it`, async () => {
    const selection = { component: 'fixture', activity: 'reviewing' };
    const events: { scope?: unknown }[] = [];
    const task = testingTask(events, {
      ...testingCapture,
      project: { [actor]: selection },
      components: {
        fixture: {
          activities: {
            [selection.activity]: { operations: ['owner-tests'], verification: ['owner-tests'] },
          },
        },
      },
      operations: {
        'owner-tests': { id: 'owner-tests', tool: 'check', command: 'fixture', network: false },
      },
    });
    const activation = new ActivationTools(task, selection, {}, new AbortController().signal);
    await activation.invoke(checkBinding, { expected: 'pass' });
    await assert.rejects(activation.invoke(checkBinding, { expected: 'fail' }), /requires pass/);
    const edit = { name: 'checked-edit', handler: 'edit' } as const;
    await assert.rejects(activation.invoke(edit, {}), /unavailable for fixture/);
    assert.equal(events.length, 1);
    assert.deepEqual(events[0]?.scope, {
      owner: 'fixture',
      activity: 'reviewing',
      expected: 'pass',
    });
  });
}

test('EX-30: MCP refuses an unknown escalation criterion and resumes with an amended request', async () => {
  const tool = { name: 'escalate', handler: 'escalate' } as const;
  const request = {
    reason: 'Existing evidence invalidated the assumption',
    question: 'Which API is authoritative?',
    criteria: ['unrelated'],
  };
  for (const activation of [
    testingActivation(),
    testingActivation({ kind: 'escalation', ...request }),
  ]) {
    assert(!activation.requestedHandoff);
    await assert.rejects(
      activation.invoke(tool, request),
      /criterion outside the accepted assignment/,
    );
    assert(!activation.requestedHandoff);
    const corrected = { ...request, criteria: ['accepted-check'] };
    await activation.invoke(tool, corrected);
    assert.deepEqual(activation.finish({}), { kind: 'escalation', ...corrected });
  }
});

test('project discovery searches captured sources without hosted history and identifies consumers', async () => {
  const tools = repositoryTools();
  const search = (input: object) =>
    tools.invoke(
      { handler: 'projectHistory', name: 'project-history' },
      { action: 'repository', input },
    );
  assert.deepEqual(await search({ path: 'guide', text: 'Find' }), {
    revision: 'fixture',
    matches: [{ path: 'guide.md', owners: ['fixture'], line: 2, text: 'Find me' }],
  });
  const since = 'a'.repeat(40);
  assert.deepEqual(await search({ since, path: 'guide' }), {
    revision: 'fixture',
    previous: since,
    changes: [{ path: 'guide.md', kind: 'M', owners: ['fixture'] }],
  });
  await assert.rejects(search({ since: 'HEAD' }));
  assert.deepEqual(await search({ operation: 'owner-tests' }), {
    revision: 'fixture',
    consumers: [{ component: 'fixture', activity: 'testing' }],
  });
});

test('history returns summaries unless exact evidence is requested', async () => {
  const task = testingTask([]);
  const frame = {
    sequence: '17',
    taskID: 'fixture',
    observation: { check: { log: 'large raw evidence' } },
  };
  Object.assign(task, { journal: { timeline: () => [frame] } });
  const tools = new ActivationTools(
    task,
    { component: 'fixture', activity: 'testing' },
    {},
    new AbortController().signal,
  );
  const history = (args: Record<string, unknown>) =>
    tools.invoke({ handler: 'history', name: 'read-execution-history' }, args);
  assert.deepEqual(await history({}), {
    through: '17',
    events: [{ sequence: '17', execution: 'fixture', fields: ['check'] }],
  });
  assert.deepEqual(await history({ after: '16', through: '17' }), {
    through: '17',
    events: [frame],
  });
});

test('captured history grants describe and enforce the selected Data arguments', () => {
  const tool = operationTool('project-history', 'projectHistory');
  const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
  assert.equal(validate({ action: 'observation', input: { sequence: '13' } }).valid, false);
  assert.equal(
    validate({ action: 'observation', input: { execution: 'receipt', sequence: '13' } }).valid,
    true,
  );
  assert.equal(validate({ action: 'repository', input: { role: 'reflector' } }).valid, true);
  assert.equal(validate({ action: 'repository', input: { since: 'a'.repeat(40) } }).valid, true);
  assert.equal(validate({ action: 'comparable-assessment' }).valid, true);
  assert.equal(validate({ action: 'scorecard' }).valid, false);
  assert.equal(validate({ action: 'scorecard', input: { execution: 'prior' } }).valid, true);
});

test('comparison uses the caller identity and cursor when invoked without arguments', async () => {
  const task = testingTask([]);
  const actor = { activation: 'call', profile: 'sol', model: 'sol', reasoning: 'medium' };
  Object.assign(task, {
    journal: {
      timeline: () => [{ sequence: '41', observation: { nativeStarted: actor } }],
      projectHistory: async (_: string, input: object) => input,
    },
  });
  const selection = { component: 'fixture', activity: 'testing' };
  const tools = new ActivationTools(task, selection, {}, new AbortController().signal);
  tools.activation = 'call';
  assert.deepEqual(
    await tools.invoke(
      { handler: 'projectHistory', name: 'project-history' },
      { action: 'comparable-assessment' },
    ),
    {
      ...selection,
      execution: 'fixture',
      revision: 'staging',
      profile: 'sol',
      model: 'sol',
      reasoning: 'medium',
      before: '41',
    },
  );
});

function repositoryTools() {
  const capture = {
    ...testingCapture,
    source: {
      revision: 'fixture',
      paths: ['guide.md'],
      read: () => 'Header\nFind me',
      changedSince: () => [
        { path: 'guide.md', kind: 'M' },
        { path: 'removed', kind: 'D' },
      ],
    },
    components: {
      fixture: {
        id: 'fixture',
        owns: ['guide.md'],
        activities: testingCapture.components.fixture.activities,
      },
    },
  };
  const task = testingTask([], capture);
  Object.assign(task, { journal: {} });
  const tools = new ActivationTools(
    task,
    { component: 'fixture', activity: 'testing' },
    {},
    new AbortController().signal,
  );
  return tools;
}

function reflectionTask() {
  return testingTask([], {
    ...testingCapture,
    operations: { 'project-history': { id: 'project-history', tool: 'projectHistory' } },
    components: {
      fixture: {
        activityFlow: { reflection: 'reflection' },
        activities: { reflection: { operations: ['project-history'] } },
      },
    },
  });
}
function comparisonActors() {
  const task = reflectionTask();
  const origin = {
    component: 'fixture',
    activity: 'updating',
    activation: 'origin',
    profile: 'sol',
    model: 'sol',
    reasoning: 'medium',
  };
  const selection = { component: 'fixture', activity: 'reflection' };
  const actor = { ...origin, ...selection, activation: 'reflect', profile: 'luna', model: 'luna' };
  Object.assign(task, {
    journal: {
      timeline: () =>
        [origin, actor].map((nativeStarted, i) => ({
          sequence: String(i + 1),
          observation: { nativeStarted },
        })),
      projectHistory: async (_: string, input: object) => input,
    },
  });
  return { task, origin, selection, actor };
}
test('Reflection compares the originating assessment, independent of its own profile', async () => {
  const { task, origin, selection, actor } = comparisonActors();
  const tools = new ActivationTools(
    task,
    selection,
    { readOnly: true, assignment: { origin } },
    new AbortController().signal,
  );
  tools.activation = actor.activation;
  const result = await tools.invoke(
    { handler: 'projectHistory', name: 'project-history' },
    { action: 'comparable-assessment' },
  );
  assert.deepEqual(result, {
    component: 'fixture',
    activity: 'updating',
    profile: 'sol',
    model: 'sol',
    reasoning: 'medium',
    execution: 'fixture',
    revision: 'staging',
    before: '1',
  });
});
