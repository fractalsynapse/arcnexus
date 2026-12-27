import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { textDigest } from '../../../../packages/foundation/src/index.js';
import { apiPlugin } from '../../src/index.js';
import { append, hostedDatabase, hostedFixture } from '../fixtures/hosted-platform.js';
import { firstGoal as capturedGoal } from '../fixtures/project.js';

export const suite = { owner: 'api-app', level: 'acceptance', tags: ['postgresql'] } as const;

test(
  'execution file reads are bound to recorded project files and opaque review evidence',
  { skip: !hostedDatabase },
  async (t) => {
    const { read, publish, firstGoal, log } = await fileFixture(t);
    const file = (key: string, sequence?: string) =>
      '/file?' + new URLSearchParams({ file: key, ...(sequence && { sequence }) });
    const pending = await read(file(firstGoal));
    assert.deepEqual(await pending.json(), {
      path: firstGoal,
      content: capturedGoal,
      note: 'Showing the captured version before delivery.',
    });
    await publish();
    await verifyCommitDiff(await read(file(firstGoal)));
    assert.notEqual((await read(file('contracts.yaml'))).status, 200);
    const view = await read('/agent-response?sequence=3');
    const [entry, unretained] = (await view.json()).result.evidence;
    assert.equal(entry.path, 'recorded-check.log');
    assert.ok(!JSON.stringify(entry).includes(log));
    const artifact = await read(file(entry.key, '3'));
    assert.equal(artifact.status, 200);
    assert.deepEqual(await artifact.json(), {
      path: 'recorded-check.log',
      content: 'Repository format passed.\n',
    });
    assert.notEqual((await read(file(log, '3'))).status, 200);
    assert.notEqual((await read(file(unretained.key, '3'))).status, 200);
    await verifyRemoval(await read(file(firstGoal, '6')), /# First goal/);
    await verifyRemoval(await read(file(firstGoal, '10')), /# Corrected goal/);
  },
);

test(
  'Run lists only retained changes by default and reads a captured repository tree on demand',
  { skip: !hostedDatabase },
  async (t) => {
    const { read, publish, firstGoal, list, execution } = await fileFixture(t, 'run');
    const suffix = (file: string) => '/file?' + new URLSearchParams({ file });
    assert.deepEqual(await (await read('/files')).json(), {
      paths: [firstGoal],
      changed: [firstGoal],
    });
    const full = await read('/files?repository=true');
    assert.equal(full.status, 200);
    assert.ok((await full.json()).paths.includes('contracts.yaml'));
    assert.notEqual((await read(suffix('contracts.yaml'))).status, 200);
    const tracked = await read(suffix('contracts.yaml') + '&repository=true');
    assert.deepEqual(await tracked.json(), { path: 'contracts.yaml', content: 'contracts: []\n' });
    assert.notEqual((await read(suffix('../contracts.yaml') + '&repository=true')).status, 200);
    await publish();
    await verifyCommitDiff(await read(suffix(firstGoal)));
    const {
      entries: [retained],
    } = await (await list()).json();
    assert.equal(retained.execution, execution);
    assert.deepEqual(retained.task, { instruction: execution, goalId: 'first', result: null });
  },
);

async function fileFixture(t: TestContext, phase: 'run' | 'plan' = 'plan') {
  const { token, platform, repository, root, directory } = await hostedFixture(t, false, true);
  const headers = { authorization: 'Bearer ' + token };
  const project = await registerProject(platform, headers, repository);
  await platform.context.use(apiPlugin(platform.authenticate));
  const execution = randomUUID();
  const firstGoal = '.arc/goals/first.md';
  const log = join(root, 'recorded-check.log');
  writeFileSync(log, 'Repository format passed.\n');
  await append(repository, execution, 1, 'started', {
    ...(phase === 'run'
      ? { taskExecution: { revision: project.revision, goalId: 'first' } }
      : { planningExecution: { revision: project.revision } }),
    editReceipt: { path: firstGoal },
  });
  await seedOutcomes(phase, repository, execution, log, firstGoal, project.revision);
  const address = 'http://arc.test/projects/' + project.id + '/' + phase + '-executions';
  return {
    firstGoal,
    repository,
    log,
    publish: () => seedDelivery(repository, execution, directory, firstGoal),
    execution,
    list: () => platform.context.api(new Request(address, { headers })),
    read: (suffix: string) =>
      platform.context.api(new Request(address + '/' + execution + suffix, { headers })),
  };
}

async function registerProject(
  platform: Awaited<ReturnType<typeof hostedFixture>>['platform'],
  headers: HeadersInit,
  repository: string,
) {
  const scope = await platform.authenticate(
    new Request('http://arc.test/', { headers }),
    'platform',
  );
  assert.ok(scope);
  return platform.context.catalog.add(scope.principal, { remote: repository });
}

async function seedOutcomes(
  phase: string,
  repository: string,
  execution: string,
  log: string,
  path: string,
  revision: string,
) {
  if (phase !== 'plan') return;
  await seedReview(repository, execution, log);
  await seedPlannerRemoval(repository, execution, path, revision);
}

async function verifyCommitDiff(changed: Response) {
  assert.equal(changed.status, 200);
  const delivered = await changed.json();
  assert.match(delivered.content, /# Delivered goal/);
  assert.deepEqual(delivered.diff, { before: upstreamGoal });
}

const upstreamGoal = capturedGoal.replace('First goal', 'Upstream goal');

async function seedDelivery(
  repository: string,
  execution: string,
  directory: string,
  path: string,
) {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
  const captured = git('rev-parse', 'HEAD');
  await append(repository, execution, 12, 'prior publication', {
    publication: {
      head: captured,
      parent: captured,
      branch: '12-outcome-files',
      target: 'staging',
      issue: '12',
    },
  });
  const baseRevision = commitChange(git, join(directory, path), upstreamGoal, 'Upstream');
  const content = upstreamGoal.replace('Upstream goal', 'Delivered goal');
  const head = commitChange(git, join(directory, path), content, 'Delivery');
  await append(repository, execution, 13, 'resumed delivery', {
    baseRevision,
    checkpoint: { head, parent: baseRevision },
  });
}

function commitChange(
  git: (...args: string[]) => string,
  path: string,
  content: string,
  message: string,
) {
  writeFileSync(path, content);
  git('add', path);
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', message);
  return git('rev-parse', 'HEAD');
}

async function verifyRemoval(removal: Response, heading: RegExp) {
  assert.equal(removal.status, 200);
  const removed = await removal.json();
  assert.match(removed.content, heading);
  assert.match(removed.note, /before removal/);
  assert.deepEqual(removed.diff, { removed: true });
}

async function seedPlannerRemoval(
  repository: string,
  execution: string,
  path: string,
  revision: string,
) {
  const activation = 'planning';
  const item = { id: 'result', type: 'agent_message', text: '{"ratings":[]}' };
  await append(repository, execution, 5, 'plan', {
    nativeStarted: { activation, component: 'planner', activity: 'planning', revision },
  });
  await append(repository, execution, 6, 'message', {
    nativeEvent: { activation, event: { type: 'item.completed', item } },
  });
  await append(repository, execution, 7, 'finish', {
    nativeFinished: { activation },
    plannerProposal: { proposal: { summary: 'Remove an outdated goal.' } },
    plannerEdits: { edits: [{ path, expected: textDigest(capturedGoal), content: null }] },
  });
  await seedCorrectedRemoval(repository, execution, path, revision);
}

async function seedCorrectedRemoval(
  repository: string,
  execution: string,
  path: string,
  revision: string,
) {
  const corrected = '# Corrected goal\n';
  await append(repository, execution, 8, 'retained correction', {
    plannerEdits: { edits: [{ path, expected: null, content: corrected }] },
  });
  const activation = 'planning-correction';
  await append(repository, execution, 9, 'plan', {
    nativeStarted: { activation, component: 'planner', activity: 'planning', revision },
  });
  const item = { id: 'correction', type: 'agent_message', text: '{"ratings":[]}' };
  await append(repository, execution, 10, 'message', {
    nativeEvent: { activation, event: { type: 'item.completed', item } },
  });
  await append(repository, execution, 11, 'finish', {
    nativeFinished: { activation },
    plannerProposal: { proposal: { summary: 'Remove the rejected correction.' } },
    plannerEdits: { edits: [{ path, expected: textDigest(corrected), content: null }] },
  });
}

async function seedReview(repository: string, execution: string, log: string) {
  const activation = 'review';
  const unretained = log + '.unretained';
  writeFileSync(unretained, 'Mounted file without an artifact receipt.\n');
  const verdict = {
    kind: 'accepted',
    candidate: 'candidate',
    criteria: [],
    evidence: [log, unretained],
  };
  await append(repository, execution, 2, 'review', {
    nativeStarted: { activation, component: 'reviewer', activity: 'assessment' },
    artifact: log,
  });
  const item = { id: 'result', type: 'agent_message', text: JSON.stringify(verdict) };
  await append(repository, execution, 3, 'message', {
    nativeEvent: { activation, event: { type: 'item.completed', item } },
  });
  await append(repository, execution, 4, 'finish', { nativeFinished: { activation }, verdict });
}

test(
  'Run metrics reconstruct the selected graph, service readiness and an exact reopened node',
  { skip: !hostedDatabase },
  async (t) => {
    const { repository, execution, read } = await fileFixture(t, 'run');
    const insert = (seq: number, body: object) =>
      append(repository, execution, seq, 'milestone', body);
    const source = { id: 'library', owner: 'parser', contribution: 'refactoring' };
    const consumer = { id: 'release', owner: 'editor', dependsOn: [source.id] };
    await insert(20, {
      plan: { milestones: [source, consumer] },
      graph: { version: 3, original: [source.id] },
    });
    await provisionGraph(insert, source.id);
    const graph = async () => (await (await read('/metrics')).json()).taskGraph;
    const first = await graph();
    assert.equal(first?.version, 3);
    assert.equal(first.nodes[0].checkpoint, 'verified');
    assert.deepEqual(first.nodes[0].services, {
      images: { api: 'pinned' },
      durationMs: 12,
      ready: true,
    });
    assert.ok(!JSON.stringify(first).includes('/sensitive'));
    assert.deepEqual(first.nodes[1].dependsOn, ['library']);
    assert.equal(first.nodes[1].original, false);
    await insert(24, { milestoneTiming: { node: source.id, phase: 'reopened', at: 30 } });
    const [reopened] = (await graph()).nodes;
    assert.equal(reopened.phase, 'reopened');
    assert.equal(reopened.deadline, 600);
    assert.equal(reopened.checkpoint, undefined);
  },
);

async function provisionGraph(insert: (seq: number, body: object) => Promise<void>, id: string) {
  await insert(21, {
    milestoneTiming: {
      node: id,
      phase: 'dispatched',
      startedAt: 10,
      at: 20,
      queuedMs: 5,
      deadline: 600,
    },
  });
  await insert(22, {
    contributionNode: id,
    developmentServices: {
      status: 0,
      images: { api: 'pinned' },
      log: '/sensitive/path',
      durationMs: 12,
    },
  });
  await insert(23, { milestoneClosed: { id: id, checkpoint: 'verified' } });
}
