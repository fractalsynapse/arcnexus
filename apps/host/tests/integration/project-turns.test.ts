import { ActivationTools } from '../../../../packages/execution/src/activation-tools.js';
import { Coordination } from '../../../../packages/coordination/src/index.js';
import { HostTask } from '../../../../packages/execution/src/index.js';
import { Agent } from '../../../../packages/agent/src/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Context } from 'cordis';
import { architecturePlugin } from '../../../../packages/architecture/src/index.js';
import { isolatedPostgresUrl } from '../../../../packages/database/src/index.js';
import { AppServerHarness } from '../../../../packages/execution/src/app-server.js';
import {
  InspectionServer,
  invoke,
} from '../../../../packages/execution/tests/fixtures/inspection-server.js';
import {
  setup,
  cleanup,
  activityTask,
  type Fixture,
} from '../../../db/tests/fixtures/hosted-analyst.js';
import { hostedToolsPlugin } from '../../src/index.js';

export const suite = {
  owner: 'host-app',
  level: 'integration',
  tags: ['postgresql', 'native'],
} as const;
const skip = !isolatedPostgresUrl || process.env.ARCNEXUS_NATIVE_TESTS !== '1';
const options = { paired: true, commands: ['cat'], resources: ['activities'] };

async function bind({ requests, owner, selection, host }: Fixture, signal: AbortSignal) {
  const directory = selection.authority.source.root;
  await requests.claim(owner);
  await requests.bind(owner, owner.request, 'assigned');
  const context = new Context();
  await context.use(architecturePlugin);
  await context.use(hostedToolsPlugin(host, { ...owner, directory }));
  const runtime = { worktree: directory, signal };
  const task = activityTask(owner.request, 'Inspect grants');
  const sockets = join(directory, '.git');
  const log = join(sockets, 'turn.log');
  return {
    agent: new Agent(context.architecture),
    service: context.hostedTools,
    runtime,
    task,
    sockets,
    log,
  };
}

test(
  'AGT-7 EX-16 the same managed thread loses earlier Bash and SQL grants on its next turn',
  { skip },
  async (t) => {
    const f = await setup(t, options);
    try {
      const { service, runtime, task, sockets, log } = await bind(f, t.signal);
      const { server, urls } = probe(sockets);
      const harness = new AppServerHarness(server, 'worker', sockets);
      await service.withTurns(harness, runtime, async (run) => {
        await run(f.selection, task, { log, executable: 'codex' }, () => {});
        await assert.rejects(invoke(sockets, urls[0]!, 'shell', { action: 'index' }), /ENOENT/);
        await run(
          { ...f.selection, activity: 'documentation' },
          task,
          { log, executable: 'codex' },
          () => {},
        );
      });
      assert.equal(urls.length, 2);
      assert.equal(urls[0], urls[1]);
      assert.deepEqual(
        server.calls.map((c) => c.method),
        ['thread/start', 'turn/start', 'turn/start', 'thread/unsubscribe'],
      );
      assert.match(server.calls[2]!.params.input[0].text, /newOrChangedCapabilities/);
    } finally {
      await cleanup(f);
    }
  },
);

test(
  'EX-16 recovery before model completion invalidates the answer and closes its socket',
  { skip },
  async (t) => {
    const f = await setup(t, options);
    try {
      const { service, runtime, task, sockets, log } = await bind(f, t.signal);
      let endpoint = '';
      const server = new InspectionServer(async (url) => {
        endpoint = url;
        await f.requests.recover(f.owner, () => true);
      });
      const harness = new AppServerHarness(server, 'worker', sockets);
      await assert.rejects(
        async () =>
          service.withTurns(harness, runtime, (run) =>
            run(f.selection, task, { log, executable: 'codex' }, () => {}),
          ),
        /claim/,
      );
      assert.ok(endpoint);
      await assert.rejects(invoke(sockets, endpoint, 'data', { action: 'index' }), /ENOENT/);
      assert.equal(server.calls.at(-1)?.method, 'thread/unsubscribe');
    } finally {
      await cleanup(f);
    }
  },
);

test(
  'EX-16 session exit drains an admitted turn before unsubscribing its conversation',
  { skip },
  async (t) => {
    const f = await setup(t, options);
    try {
      const { service, runtime, task, sockets, log } = await bind(f, t.signal);
      const server = new InspectionServer(async () => {});
      const harness = new AppServerHarness(server, 'worker', sockets);
      let reply: Promise<unknown> | undefined;
      let retired: (() => Promise<unknown>) | undefined;
      await service.withTurns(harness, runtime, async (run) => {
        retired = () => run(f.selection, task, { log, executable: 'codex' }, () => {});
        reply = retired();
      });
      const closed = server.calls.at(-1)?.method;
      await reply;
      assert.equal(closed, 'thread/unsubscribe');
      assert.ok(retired);
      await assert.rejects(retired(), /outside active sequence/);
    } finally {
      await cleanup(f);
    }
  },
);

function probe(sockets: string, discovery = false) {
  const urls: string[] = [];
  const server = new InspectionServer(async (url) => {
    urls.push(url);
    const cat = await invoke(sockets, url, 'shell', {
      action: 'bash',
      exec: 'cat contracts/guide.md',
    });
    const sql = await invoke(sockets, url, 'data', {
      action: 'sql',
      exec: 'SELECT * FROM activities',
    });
    if (urls.length === 1) {
      assert.match(JSON.parse(cat.content[1]!.text).stdout, /Fixture guide/);
      if (discovery) {
        assert.ok(sql.isError);
        const index = await invoke(sockets, url, 'shell', { action: 'index' });
        assert.doesNotMatch(index.content[1]!.text, /arc-question/);
        return;
      }
      assert.ok(Array.isArray(JSON.parse(sql.content[1]!.text)));
    }
    for (const result of [cat, sql])
      assert.equal(!!result.isError, urls.length > 1, result.content[1]?.text);
  });
  return { server, urls };
}

test('EX-16 workflow clients receive only their own correction turn', { skip }, async (t) => {
  const f = await setup(t, { ...options, commands: ['arc-question'] });
  try {
    const { service, runtime, task, sockets, log } = await bind(f, t.signal);
    const received: string[] = [];
    const server = new InspectionServer(async (url) => {
      const command = { action: 'bash', exec: 'arc-question ask' };
      const result = await invoke(sockets, url, 'shell', command);
      assert.ok(!result.isError, result.content[1]?.text);
    });
    const harness = new AppServerHarness(server, 'worker', sockets);
    await service.withTurns(
      harness,
      {
        ...runtime,
        bindServices({ activity }, { goal }) {
          return questionService(received, activity, goal);
        },
      },
      async (run) => {
        for (const goal of ['first', 'second'])
          await run(f.selection, { ...task, goal }, { log, executable: 'codex' }, () => {});
      },
    );
    assert.deepEqual(received, ['maintenance/first/ask', 'maintenance/second/ask']);
  } finally {
    await cleanup(f);
  }
});

function questionService(received: string[], activity: string, goal: string | undefined) {
  const ask = async ([arg]: string[]) => {
    received.push([activity, goal, arg].join('/'));
    return { status: 0, stdout: 'accepted', stderr: '' };
  };
  return new Map([['arc-question', ask]]);
}

test('EX-16 recovery before activation prevents workflow binding', { skip }, async (t) => {
  const f = await setup(t, options);
  try {
    const { service, runtime, task, sockets, log } = await bind(f, t.signal);
    await f.requests.recover(f.owner, () => true);
    const server = new InspectionServer(async () => assert.fail('unexpected model turn'));
    const harness = new AppServerHarness(server, 'worker', sockets);
    const bindServices = () => assert.fail('unexpected workflow binding');
    await assert.rejects(
      service.withTurns(harness, { ...runtime, bindServices }, (run) =>
        run(f.selection, task, { log, executable: 'codex' }, () => {}),
      ),
      /claim/,
    );
    assert.deepEqual(server.calls, []);
  } finally {
    await cleanup(f);
  }
});

test('EX-16 admitted HostTask uses only its claimed Shell and Data', { skip }, async (t) => {
  const f = await setup(t, options);
  try {
    const { agent, task, session, urls } = await admitted(f, t.signal);
    const bindings = t.mock.method(ActivationTools.prototype, 'commands');
    try {
      await session.activate(agent, f.selection, task, t.signal);
      assert.equal(urls.length, 1);
      const events = session.observations<{ operation?: { name: string; phase: string } }>();
      const done = events.flatMap(({ operation }) =>
        operation?.phase === 'completed' ? [operation.name] : [],
      );
      assert.deepEqual(done, ['shell', 'data']);
      await f.requests.recover(f.owner, () => true);
      await assert.rejects(session.activate(agent, f.selection, task, t.signal), /claim/);
      assert.equal(urls.length, 1);
      assert.equal(bindings.mock.callCount(), 1);
    } finally {
      session.close();
    }
  } finally {
    await cleanup(f);
  }
});

test(
  'EX-16 recovery while opening the HostTask endpoint prevents inference',
  { skip },
  async (t) => {
    const f = await setup(t, options);
    try {
      const { agent, task, session, urls } = await admitted(f, t.signal, false, async () => {
        await f.requests.recover(f.owner, () => true);
      });
      try {
        await assert.rejects(session.activate(agent, f.selection, task, t.signal), /claim/);
        assert.deepEqual(urls, []);
      } finally {
        session.close();
      }
    } finally {
      await cleanup(f);
    }
  },
);

test(
  'EX-16 managed discovery excludes mutable files and broader activity grants',
  { skip },
  async (t) => {
    const f = await setup(t, { ...options, commands: ['cat', 'arc-question'] });
    try {
      const { service, runtime, task, sockets, log } = await bind(f, t.signal);
      const { server, urls } = probe(sockets, true);
      const harness = new AppServerHarness(server, 'worker', sockets);
      writeFileSync(join(runtime.worktree, 'contracts/guide.md'), 'Uncommitted change');
      await service.withTurns(
        harness,
        { ...runtime, bindServices: () => assert.fail('unexpected services') },
        (run) =>
          run(
            f.selection,
            { ...task, capturedDocumentation: { type: 'object' } },
            { log, executable: 'codex' },
            () => {},
          ),
      );
      assert.equal(urls.length, 1);
    } finally {
      await cleanup(f);
    }
  },
);

test(
  'EX-16 documentation sees only pinned files and no inquiry or analytical grants',
  { skip },
  async (t) => {
    const f = await setup(t, { ...options, commands: ['cat', 'arc-question'] });
    try {
      const { agent, session, task, urls } = await admitted(f, t.signal, true);
      try {
        writeFileSync(join(session.worktree!, 'contracts/guide.md'), 'Uncommitted change');
        await session.activate(
          agent,
          f.selection,
          { ...task, capturedDocumentation: { type: 'object' } },
          t.signal,
        );
        assert.equal(urls.length, 1);
      } finally {
        session.close();
      }
    } finally {
      await cleanup(f);
    }
  },
);

async function admitted(
  f: Fixture,
  signal: AbortSignal,
  discovery = false,
  opened?: () => Promise<void>,
) {
  const { agent, service, runtime, task, sockets } = await bind(f, signal);
  const { server, urls } = probe(sockets, discovery);
  const harness = new AppServerHarness(server, 'worker', sockets);
  const capture = f.selection.authority;
  const journal = new Coordination(sockets).admit(capture.source.remote, task.goal);
  assert('close' in journal);
  const config = {
    capture,
    harness,
    async projectTools(...args: Parameters<typeof service.activate>) {
      const endpoint = await service.activate(...args);
      await opened?.();
      return endpoint;
    },
    storage: sockets,
    common: sockets,
    executable: 'codex',
    base: 'staging',
    fresh: true,
  };
  const session = new HostTask(config, task.goal, journal);
  session.worktree = runtime.worktree;
  return { agent, task, session, urls };
}
