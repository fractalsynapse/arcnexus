import ts from 'typescript';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { AdoptionFixture } from '../../../execution/tests/fixtures/architecture-adoption.js';
import { RecoveredProject } from '../../../verification/tests/fixtures/recovered-project.js';
import {
  reconcileCheckpoint,
  recheckIntegration,
  editFingerprint,
  openContribution,
  saveCheckpoint,
  type ContributionWorkspace,
} from '../../../execution/src/index.js';
import { hostContribution, integrateContribution } from '../../src/index.js';

export const suite = { owner: 'delivery', level: 'integration', tags: ['regression'] } as const;

async function edit(space: ContributionWorkspace, path: string, content: string) {
  return space.run(async () => {
    const owner = space.binding.owner;
    const expected = editFingerprint(space.path, space.task.capture, owner, path);
    space.task.edits(owner, 'implementation', [{ path, expected, content }]);
    return saveCheckpoint(space.task)!.head;
  });
}

/** Exercise the production recheck with a component declaring activity-level verification. */
async function checkActivities(space: ContributionWorkspace, commit: string, signal: AbortSignal) {
  await recheckIntegration(space, checkedNode, commit, signal);
}

const checkedNode = {
  id: 'B',
  owner: 'work',
  criteria: [],
  steps: [
    { activity: 'implementation', checklist: [] },
    { activity: 'release', checklist: [] },
  ],
} as const;

test('DE-16 parallel verified contributions merge both parents and recheck changed inputs', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const a = openContribution(task, { id: 'A', owner: 'work' });
  const b = openContribution(task, { id: 'B', owner: 'work' });
  const headA = await edit(a, 'checked.txt', 'checked-a');
  const headB = await edit(b, 'baseline.txt', 'record-b');
  const seen: string[] = [];
  const passing = async (commit: string) => {
    seen.push(commit);
    await checkActivities(b, commit, t.signal);
  };
  const [first, second] = await Promise.all([
    integrateContribution(a, headA, passing, t.signal),
    integrateContribution(b, headB, passing, t.signal),
  ]);
  assert(first.kind === 'integrated' && second.kind === 'integrated');
  assert.equal(second.parent, first.head);
  assert.equal(project.git(task.worktree!, 'rev-parse', 'HEAD^2'), headB);
  assert.equal(project.git(task.worktree!, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(task.worktree!, 'checked.txt'), 'utf8'), 'checked-a');
  assert.equal(readFileSync(join(task.worktree!, 'baseline.txt'), 'utf8'), 'record-b');
  assert.deepEqual(seen, [second.head]);
  assert.deepEqual(await integrateContribution(b, headB, passing, t.signal), second);
  assert.deepEqual(seen, [second.head]);
});

test('DE-16 conflict, stale proof and rejected prospective changes leave the central head unchanged', async (t) => {
  const { task } = new RecoveredProject(t);
  const a = openContribution(task, { id: 'A', owner: 'work' });
  const b = openContribution(task, { id: 'B', owner: 'work' });
  const c = openContribution(task, { id: 'C', owner: 'work' });
  const head = await edit(a, 'checked.txt', 'checked-a');
  const conflict = await edit(b, 'checked.txt', 'checked-b');
  const stale = await edit(c, 'baseline.txt', 'stale');
  const final = await edit(c, 'baseline.txt', 'unverified');
  const fail = async () => {
    throw Error('Affected consumer failed');
  };
  const first = await integrateContribution(a, head, fail, t.signal);
  assert(first.kind === 'integrated');
  const result = await integrateContribution(b, conflict, fail, t.signal);
  assert(result.kind === 'conflict' && result.diagnostic.includes('checked.txt'));
  await assert.rejects(integrateContribution(c, stale, fail, t.signal), /changed/);
  await assert.rejects(integrateContribution(c, final, fail, t.signal), /Affected consumer failed/);
  assert.equal(readFileSync(join(task.worktree!, 'checked.txt'), 'utf8'), 'checked-a');
  assert.equal(
    readFileSync(join(task.worktree!, 'baseline.txt'), 'utf8'),
    'Original staging bytes\n',
  );
});

test('DE-16 an interrupted acknowledgement reconciles the exact retained commit once', async (t) => {
  const { task } = new RecoveredProject(t);
  const space = openContribution(task, { id: 'recovery', owner: 'work' });
  const head = await edit(space, 'baseline.txt', 'new baseline');
  const note = task.note.bind(task);
  const loss = t.mock.method(task, 'note', (...args: Parameters<typeof task.note>) => {
    if ('milestoneIntegrated' in args[0]) throw Error('lost acknowledgement');
    return note(...args);
  });
  const submit = () =>
    integrateContribution(space, head, async () => assert.fail('duplicate check'), t.signal);
  await assert.rejects(submit(), /lost acknowledgement/);
  loss.mock.restore();
  const integrated = await submit();
  assert(integrated.kind === 'integrated');
  const events = task.observations<{
    integrationIntent?: { head: string };
    milestoneIntegrated?: unknown;
  }>();
  assert.deepEqual(
    events.flatMap((e) => (e.integrationIntent ? [e.integrationIntent.head] : [])),
    [integrated.head],
  );
  assert.equal(events.filter((e) => e.milestoneIntegrated).length, 1);
});

test('DE-16 an intervening commit invalidates a prospective recheck before CAS', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const a = openContribution(task, { id: 'first', owner: 'work' });
  const b = openContribution(task, { id: 'second', owner: 'work' });
  const initial = await edit(a, 'checked.txt', 'a');
  const second = await edit(b, 'baseline.txt', 'b');
  const pass = async () => {};
  await integrateContribution(a, initial, pass, t.signal);
  const c = openContribution(task, { id: 'third', owner: 'work' });
  const last = await edit(c, 'checked.txt', 'c');
  const inspected: string[] = [];
  const merged = await integrateContribution(
    b,
    second,
    async (commit) => {
      inspected.push(project.git(task.worktree!, 'show', commit + ':checked.txt'));
      if (inspected.length === 1) await integrateContribution(c, last, pass, t.signal);
    },
    t.signal,
  );
  assert.equal(merged.kind, 'integrated');
  assert.deepEqual(inspected, ['a', 'c']);
});

test('DE-16 keep the task head fixed until provider confirmation returns', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const a = openContribution(task, { id: 'first', owner: 'work' });
  const b = openContribution(task, { id: 'second', owner: 'work' });
  const first = await edit(a, 'checked.txt', 'first');
  const second = await edit(b, 'baseline.txt', 'second');
  const current = () => project.git(task.worktree!, 'rev-parse', 'HEAD');
  const confirmations: string[] = [];
  const confirm = async () => {
    const head = current();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(current(), head);
    confirmations.push(head);
  };
  const entries = await Promise.all([
    integrateContribution(a, first, async () => {}, t.signal, confirm),
    integrateContribution(b, second, async () => {}, t.signal, confirm),
  ]);
  assert.deepEqual(
    confirmations,
    entries.map((e) => e.kind === 'integrated' && e.head),
  );
});

for (const dirty of [false, true])
  test(
    'DE-16 retirement binds to the integrated contribution and refuses dirty state: ' + dirty,
    async (t) => {
      const project = new RecoveredProject(t);
      const { task } = project;
      const work = openContribution(task, { id: 'done', owner: 'work' });
      const source = await edit(work, 'checked.txt', 'saved');
      const merged = await integrateContribution(work, source, async () => {}, t.signal);
      assert(merged.kind === 'integrated');
      const finish = () => task.finish({ kind: 'merged', commit: merged.head, evidence: [] });
      if (dirty) {
        writeFileSync(join(work.path, 'unrecorded.txt'), 'preserve');
        assert.throws(finish, /changed|dirty/i);
      } else finish();
      assert.equal(existsSync(work.path), dirty);
      assert.equal(
        project.git(
          project.root,
          'for-each-ref',
          '--format=%(objectname)',
          'refs/heads/' + work.branch,
        ),
        dirty ? source : '',
      );
      assert.equal(project.git(project.root, 'show', merged.head + ':checked.txt'), 'saved');
    },
  );

test('DE-16 a checked repair resolves a sibling conflict on the original branch and verifies the combined tree', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const a = openContribution(task, { id: 'threshold', owner: 'work' });
  const b = openContribution(task, { id: 'currency', owner: 'work' });
  const before = await edit(b, 'checked.txt', 'currency additions\n');
  const pass = async () => {};
  const incoming = await edit(a, 'checked.txt', 'threshold addition\n');
  await integrateContribution(a, incoming, pass, t.signal);
  const conflict = await integrateContribution(b, before, pass, t.signal);
  assert.equal(conflict.kind, 'conflict');
  const untouched = await edit(b, 'baseline.txt', 'unrelated');
  assert.equal((await integrateContribution(b, untouched, pass, t.signal)).kind, 'conflict');
  const resumed = openContribution(task, b.binding);
  assert.equal(resumed.branch, b.branch);
  const combined = 'threshold addition plus currency additions\n';
  const repaired = await edit(resumed, 'checked.txt', combined);
  const observed: string[] = [];
  const validate = async (commit: string) => {
    observed.push(project.git(task.worktree!, 'show', commit + ':checked.txt'));
  };
  const result = await integrateContribution(resumed, repaired, validate, t.signal);
  assert.equal(result.kind, 'integrated');
  assert.deepEqual(observed, [combined.trim()]);
  assert.equal(readFileSync(join(task.worktree!, 'checked.txt'), 'utf8'), combined);
  assert.equal(readFileSync(join(task.worktree!, 'baseline.txt'), 'utf8'), 'unrelated');
});

for (const failure of ['none', 'journal', 'checkout'] as const)
  test(
    'DE-16 an interrupted requester receives its approved delivery in the same checkout, loss at ' +
      failure,
    async (t) => {
      const { task } = new RecoveredProject(t);
      const node = { id: 'quotes', owner: 'work', dependsOn: ['rates'] };
      const requester = openContribution(task, { id: node.id, owner: node.owner });
      const original = await edit(requester, 'checked.txt', 'price quote');
      const integrated = await landRates(task, t.signal);
      assert.equal(openContribution(task, { id: node.id, owner: node.owner }).head(), original);
      task.note({ milestoneClosed: { id: 'rates', owner: 'work', checkpoint: integrated.head } });
      const resume = () => openContribution(task, node);
      if (failure !== 'none') loseDependencyReturn(t, task, resume, failure);
      const returned = resume();
      assert.equal(returned.path, requester.path);
      assert.equal(returned.binding.base, requester.binding.base);
      assert.equal(readFileSync(join(returned.path, 'checked.txt'), 'utf8'), 'price quote');
      assert.equal(readFileSync(join(returned.path, 'baseline.txt'), 'utf8'), 'new rates');
      const head = returned.verifiedHead();
      assert.notEqual(head, original);
      assert.equal(resume().verifiedHead(), head);
      assert.equal(
        task.observations<{ dependencyIntent?: unknown }>().filter((e) => e.dependencyIntent)
          .length,
        1,
      );
      const result = await integrateContribution(returned, head, async () => {}, t.signal);
      assert.equal(result.kind, 'integrated');
    },
  );

function loseDependencyReturn(
  t: import('node:test').TestContext,
  task: ContributionWorkspace['task'],
  resume: () => unknown,
  at: 'journal' | 'checkout',
) {
  const note = task.note.bind(task);
  const loss = t.mock.method(task, 'note', (...args: Parameters<typeof task.note>) => {
    if (at === 'checkout' && 'dependencyApplied' in args[0]) throw Error('after checkout');
    const result = note(...args);
    if (at === 'journal' && 'dependencyIntent' in args[0]) throw Error('after journal');
    return result;
  });
  assert.throws(resume, new RegExp('after ' + at));
  loss.mock.restore();
}

async function landRates(task: ContributionWorkspace['task'], signal: AbortSignal) {
  const supplier = openContribution(task, { id: 'rates', owner: 'work' });
  const revision = await edit(supplier, 'baseline.txt', 'new rates');
  const integrated = await integrateContribution(
    supplier,
    revision,
    async () => assert.fail('unchanged baseline'),
    signal,
  );
  assert(integrated.kind === 'integrated');

  return integrated;
}

test('DE-16 refuse an unconfirmed dependency and preserve requester files when a delivery intersects its edits', async (t) => {
  const { task } = new RecoveredProject(t);
  const node = { id: 'pricing-display', owner: 'work', dependsOn: ['rates'] };
  const space = openContribution(task, node);
  const original = await edit(space, 'baseline.txt', 'unsubmitted currency work');
  const delivery = await landRates(task, t.signal);
  const close = (checkpoint: string) =>
    task.note({ milestoneClosed: { id: 'rates', owner: 'work', checkpoint } });
  close(original);
  assert.throws(() => openContribution(task, node), /Unconfirmed supplier integration/);
  close(delivery.head);
  const returned = openContribution(task, node);
  assert.match(returned.deliveryConflict ?? '', /baseline\.txt/);
  assert.equal(returned.verifiedHead(), original);
  assert.equal(
    readFileSync(join(returned.path, 'baseline.txt'), 'utf8'),
    'unsubmitted currency work',
  );
  const combined = 'combined currency and rates';
  await edit(returned, 'baseline.txt', combined);
  const resolved = openContribution(task, node);
  assert.equal(resolved.deliveryConflict, undefined);
  assert.equal(readFileSync(join(resolved.path, 'baseline.txt'), 'utf8'), combined);
});

const eventsFile = 'src/events.ts';
const codecFile = 'client/codec.ts';
const schema =
  "import type {Codec} from '../client/codec.js'; export interface Event { value:string }; export type Handler=Codec;";
const codec = "import type {Event} from '../src/events.js'; export type Codec=(e:Event)=>string;";

function compile(root: string, without?: string) {
  const options = { strict: true, noEmit: true, types: [], skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const exists = host.fileExists;
  host.fileExists = (path) => (!without || !path.endsWith(without) ? exists(path) : false);
  const files = [eventsFile, codecFile]
    .filter((path) => path !== without)
    .map((path) => join(root, path));
  const program = ts.createProgram(files, options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => d.code);
}

async function paused(t: import('node:test').TestContext) {
  const { task, workspace } = new AdoptionFixture(t, 'sequence');
  const node = { id: 'events', owner: 'service' };
  const supplier = { id: 'adapter', owner: 'client', checkpointFrom: node.id };
  const source = openContribution(task, node);
  const request = {
    kind: 'supplier',
    owner: supplier.owner,
    requester: node.id,
    milestone: supplier.id,
  };
  const producer = await edit(source, eventsFile, schema);
  await source.run(async () => {
    await reconcileCheckpoint(task, t.signal);
    task.note({ activation: { milestone: node.id, owner: node.owner, outcome: request } });
  });
  task.note({ feedback: request });
  task.note({ supplier: { milestone: supplier.id, request } });
  return { task, workspace, node, supplier, producer, source };
}

test('DE-16 separately owned circular build inputs return to the requester before joint task integration', async (t) => {
  const { task, workspace, node, supplier, producer } = await paused(t);
  const work = openContribution(task, supplier);
  assert.equal(work.verifiedHead(), producer);
  assert.equal(readFileSync(join(work.path, eventsFile), 'utf8'), schema);
  await work.run(async () =>
    assert.throws(() => task.edits('service', 'implementation', []), /Foreign/),
  );
  const head = await edit(work, codecFile, codec);
  assert.deepEqual(compile(work.path, eventsFile), [2307]);
  assert.deepEqual(compile(work.path, codecFile), [2307]);
  assert.deepEqual(compile(work.path), []);
  const pass = async () => {};
  const result = await integrateContribution(work, head, pass, t.signal);
  assert(result.kind === 'integrated');
  assert.equal(existsSync(join(workspace, codecFile)), false);
  assert.equal(existsSync(join(workspace, eventsFile)), false);
  task.note({ milestoneClosed: { id: supplier.id, checkpoint: result.head } });
  const resume = () => openContribution(task, { ...node, dependsOn: [supplier.id] });
  loseDependencyReturn(t, task, resume, 'journal');
  const resumed = resume();
  assert.equal(readFileSync(join(resumed.path, codecFile), 'utf8'), codec);
  assert.equal(
    (await integrateContribution(resumed, resumed.verifiedHead(), pass, t.signal)).kind,
    'integrated',
  );
  assert.equal(readFileSync(join(workspace, codecFile), 'utf8'), codec);
  assert.deepEqual(compile(workspace), []);
});

test('DE-16 refuse an unrelated paused requester or a changed private checkpoint', async (t) => {
  const { task, supplier, source } = await paused(t);
  assert.throws(
    () => openContribution(task, { ...supplier, checkpointFrom: 'unrelated' }),
    /requester/,
  );
  writeFileSync(join(source.path, 'src/service.txt'), 'unrecorded');
  assert.throws(() => openContribution(task, supplier), /changed/i);
});

function localPublication(t: import('node:test').TestContext, task: ContributionWorkspace['task']) {
  const provider = task.provider(t.signal);
  let head: string | undefined;
  t.mock.method(task, 'provider', () => provider);
  t.mock.method(provider, 'remoteHead', async () => head);
  t.mock.method(provider, 'push', async (_root: string, _branch: string, sha: string) => {
    head = sha;
  });
  t.mock.method(provider, 'workComment', async () => {});
}

for (const pass of [false, true])
  test(
    'DE-16 run the owner check on the prospective merge, pass=' + pass,
    { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
    async (t) => {
      const project = new RecoveredProject(t, {
        check:
          "const read=p=>require('node:fs').readFileSync(p,'utf8'); if(read('checked.txt')!=='sibling'||read('baseline.txt')!=='compatible')process.exit(1);",
      });
      const { task } = project;
      const a = openContribution(task, { id: 'A', owner: 'work' }),
        b = openContribution(task, { id: 'B', owner: 'work' });
      const first = await edit(a, 'checked.txt', 'sibling');
      await edit(b, 'baseline.txt', pass ? 'compatible' : 'invalid');
      await integrateContribution(a, first, async () => {}, t.signal);
      const original = project.git(task.worktree!, 'rev-parse', 'HEAD');
      localPublication(t, task);
      const result = hostContribution(task, checkedNode, t.signal)!.integrate(t.signal);
      if (pass) assert.equal((await result).kind, 'integrated');
      else {
        await assert.rejects(result, /Contribution integration check failed: node probe.cjs/);
        assert.equal(project.git(task.worktree!, 'rev-parse', 'HEAD'), original);
      }
      assert(
        task
          .observations<{ check?: { id: string; status: number } }>()
          .some((e) => e.check?.id === 'node probe.cjs' && e.check.status === (pass ? 0 : 1)),
      );
    },
  );

test('DE-16 a delivered prerequisite does not discard an interrupted checked edit', async (t) => {
  const { task } = new RecoveredProject(t);
  const node = { id: 'prices', owner: 'work', dependsOn: ['rates'] };
  const resume = () => openContribution(task, node);
  resume();
  const delivery = await landRates(task, t.signal);
  task.note({ milestoneClosed: { id: 'rates', owner: 'work', checkpoint: delivery.head } });
  const space = resume();
  const path = 'checked.txt';
  const head = space.verifiedHead();
  await space.run(async () => {
    const expected = editFingerprint(space.path, task.capture, node.owner, path);
    task.edits(node.owner, 'implementation', [{ path, expected, content: 'in progress' }]);
  });
  const reopened = resume();
  await reopened.run(async () => {
    assert.equal(reopened.head(), head);
    assert.equal(readFileSync(join(reopened.path, path), 'utf8'), 'in progress');
    assert(saveCheckpoint(task));
  });
});
