import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { Workflow, type TaskEvent } from '../../../workflow/src/index.js';
import { provisioning } from '../../src/provisioning.js';
import { missingPrediction } from '../../src/sequence-replay.js';
import { SupplierTask, milestone } from '../../../workflow/tests/fixtures/supplier-task.js';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { RecoveredProject } from '../../../verification/tests/fixtures/recovered-project.js';
import {
  steward,
  editFingerprint,
  openContribution,
  saveCheckpoint,
  type HostTask,
} from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

function change(task: HostTask, path: string, content: string) {
  const expected = editFingerprint(task.worktree!, task.capture, 'work', path);
  task.edits('work', 'implementation', [{ path, expected, content }]);
  return saveCheckpoint(task)!.head;
}

test('EX-11 task and sibling checkouts remain independent during overlapping checked edits', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const original = task.worktree!;
  const first = openContribution(task, { id: 'invoice', owner: 'work' });
  const other = openContribution(task, { id: 'summary', owner: 'work' });
  assert.notEqual(first.path, other.path);
  const [a, b] = await Promise.all(
    [first, other].map((space, i) =>
      space.run(async () => {
        await new Promise<void>((done) => setImmediate(done));
        assert.equal(task.worktree, space.path);
        assert.equal(task.branch, space.branch);
        return change(task, 'checked.txt', 'new ' + i);
      }),
    ),
  );
  assert.notEqual(a, b);
  assert.equal(task.worktree, original);
  assert.equal(task.branch, '7-task');
  assert.equal(project.git(original, 'rev-parse', 'HEAD'), project.checkpoint);
  assert.equal(project.git(first.path, 'rev-parse', 'HEAD'), a);
  assert.equal(project.git(other.path, 'rev-parse', 'HEAD'), b);
  assert.equal(readFileSync(join(first.path, 'checked.txt'), 'utf8'), 'new 0');
  const resumed = openContribution(task, { id: 'invoice', owner: 'work' });
  assert.equal(resumed.path, first.path);
  assert.equal(resumed.head(), a);
  assert.throws(() => openContribution(task, { id: 'invoice', owner: 'auditor' }), /owner/i);
});

test('EX-11 missing receipts and a branch outside its checkpoint fail before integration', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const node = { id: 'document', owner: 'work' };
  const space = openContribution(task, node);
  await space.run(async () => {
    writeFileSync(join(space.path, 'checked.txt'), 'without receipt');
    assert.throws(() => saveCheckpoint(task), /Unrecorded contents/);
  });
  project.commit(space.path, 'unverified');
  assert.throws(() => openContribution(task, node), /checkpoint/);
  assert.equal(project.git(task.worktree!, 'rev-parse', 'HEAD'), project.checkpoint);
});

test('EX-11 overlapping dispatch cannot borrow a sibling writer or enter an existing lease', async (t) => {
  const { task } = new RecoveredProject(t);
  const node = { id: 'case', owner: 'work' };
  const workspace = openContribution(task, node);
  const second = openContribution(task, node);
  await workspace.run(async () => {
    await assert.rejects(
      second.run(async () => {}),
      /active/i,
    );
    assert.throws(() => task.edits('auditor', 'implementation', []), /Foreign milestone owner/);
  });
  await second.run(async () => assert.equal(task.worktree, workspace.path));
});

function laterWork(task: HostTask) {
  const nodes = ['earlier', 'later'].map((id) => ({
    id,
    owner: 'work',
    criteria: [{ id, description: id }],
    steps: [],
  }));
  task.record({
    plan: {
      focus: { purpose: 'work', objectives: ['goal'], constraints: ['scope'] },
      milestones: nodes,
    },
  });
  return openContribution(task, nodes[1]!);
}

test('EX-11 checks bind to the scoped milestone even when the same owner has an earlier unfinished sibling', async (t) => {
  const { task } = new RecoveredProject(t);
  const later = laterWork(task);
  await later.run(async () => {
    const check = {
      id: 'check',
      status: 0,
      log: task.store('probe.log', 'ok'),
      command: 'node',
      args: [],
      cwd: later.path,
      durationMs: 0,
    };
    task.note({ check, scope: { owner: 'work', activity: 'implementation', expected: 'pass' } });
  });
  const assigned = task
    .observations<{ obligation?: { assignment: string } }>()
    .findLast((e) => e.obligation);
  assert.equal(assigned?.obligation?.assignment, 'later');
});

for (const required of [true, false])
  test(
    'Workflow holds only for missing declared development services, required=' + required,
    async (t) => {
      const { task } = new RecoveredProject(t, required ? { services: ['ledger'] } : {});
      if (!required) task.config.testStackSocket = join(task.worktree!, 'unused.socket');
      const flow = new SupplierTask('already-complete');
      const work = openContribution(task, { id: 'statement', owner: 'work' });
      flow.delivery.contribution = () => ({
        run: (action) => work.run(action, t.signal),
        integrate: async () => ({ kind: 'integrated', head: work.head() }),
      });
      const result = await flow.run();
      assert.equal(result.kind, required ? 'blocked' : 'merged', JSON.stringify(result));
      if (required) {
        assert('reason' in result);
        assert.match(result.reason, /development service provider/i);
        assert.deepEqual(flow.calls, []);
      }
    },
  );

for (const catalog of [true, false])
  test(
    'moved-staging catalog revalidation skips only protected work, catalog=' + catalog,
    async (t) => {
      const project = new RecoveredProject(t, { check: 'process.exit(1)' });
      const { task } = project;
      t.mock.getter(task.journal, 'parallelPublication', () => true);
      const node = {
        id: 'stage',
        owner: 'work',
        steps: [{ activity: 'implementation', checklist: [] }],
        criteria: [],
        ...(catalog && { catalogPaths: ['.arc/architecture/project.yaml'] }),
      };
      task.record({
        plan: {
          focus: { purpose: 'Assess staging', objectives: [], constraints: [] },
          milestones: [node],
        },
      });
      task.record({ position: { completed: 1, accepted: ['stage'], activities: {} } });
      task.note({ stagingPreparation: { revision: task.capture.source.revision } });
      t.mock.method(task, 'pendingCheck', () => {
        throw Error('ordinary owner gate selected');
      });
      if (catalog) await project.assemble();
      else await assert.rejects(project.assemble(), /ordinary owner gate selected|Recheck work/);
    },
  );

test('EX-11 redispatch after trial acknowledgement admits only recorded interrupted edits', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const node = { id: 'recovered', owner: 'work' };
  const space = openContribution(task, node);
  task.note({
    milestoneTiming: {
      phase: 'trial',
      node: node.id,
      evidence: 'recovery',
      answer: { ordinal: 1 },
    },
  });
  const path = 'checked.txt';
  await space.run(async () => {
    const expected = editFingerprint(space.path, task.capture, node.owner, path);
    task.edits(node.owner, 'implementation', [{ path, expected, content: 'authorized' }]);
  });
  const file = join(space.path, path);
  const resume = () => openContribution(task, node).run(async () => readFileSync(file, 'utf8'));
  writeFileSync(file, 'foreign');
  await assert.rejects(resume(), /Unrecorded/);
  project.git(space.path, 'add', path);
  writeFileSync(file, 'authorized');
  await assert.rejects(resume(), /Unrecorded/);
  project.git(space.path, 'restore', '--staged', path);
  assert.equal(await resume(), 'authorized');
});

function stoppedWorkspace(t: import('node:test').TestContext, exit: number) {
  const { task } = new RecoveredProject(t, { check: 'process.exit(' + exit + ')' });
  t.mock.getter(task.journal, 'stagingReceipt', () => 'receipt');
  Object.assign(task.config, { localExploration: {} });
  const node = milestone('archive', 'work', ['implementation']);
  const work = task.capture.components.work!;
  const verification = {
    after: 'implementation',
    regression: 'required' as const,
    commands: ['node probe.cjs'],
  };
  const activityFlow = { ...work.activityFlow, verification };
  task.capture = {
    ...task.capture,
    components: { ...task.capture.components, work: { ...work, activityFlow } },
  };
  const space = openContribution(task, node);
  task.note({
    plan: {
      focus: { purpose: 'Archive', objectives: ['Read'], constraints: ['Read only'] },
      milestones: [node],
    },
  });
  return { task, node, space };
}

function answerContext({ task, node, space }: ReturnType<typeof stoppedWorkspace>) {
  const evidence = 'answer',
    source = 'original',
    observations = 'Confirmed by archive';
  const caller = {
    milestone: node.id,
    owner: node.owner,
    step: 'implementation',
    index: node.steps.findIndex((s) => s.activity === 'implementation'),
  };
  const activation = {
    ...caller,
    outcome: {
      kind: 'escalation',
      reason: 'missing archive',
      criteria: ['archive'],
      question: 'Which archive?',
      evidence: [],
    },
  };
  const claim = { head: space.head(), authority: task.capture.source.revision, observations };
  task.evidence.push(evidence, source);
  task.note({ operatorObservation: { ...caller, ...claim, evidence: source } });
  const at = Date.now() - 1;
  task.note({ milestoneTiming: { ...clock(at - 1), phase: 'submitted' } });
  task.note({ milestoneTiming: { ...clock(at - 1), phase: 'dispatched', node: node.id } });
  task.note({ milestoneTiming: { ...clock(at), phase: 'trial', node: node.id, evidence: source } });
  task.note({ activation });
  return { task, node, space, evidence, source, claim, activation };
}

function answerArchive(t: import('node:test').TestContext, exit: number) {
  const { task, node, space, evidence, source, claim, activation } = answerContext(
    stoppedWorkspace(t, exit),
  );
  const proof = {
    ...claim,
    activation,
    ordinal: 1,
    receipt: 'receipt',
    execution: task.taskID,
    branch: space.branch,
    action: 'resumeEscalation',
    trialStartedAt: Date.now(),
    evidenceOnly: { base: claim.head, criteria: node.criteria, source },
  };
  const question = 'Which archive?';
  task.note({
    actor: task.capture.project.director,
    clarification: { question, scope: 'archive', evidence, answer: JSON.stringify(proof) },
  });
  task.note({ outcome: { kind: 'blocked', reason: question } });
  return { task, node, space, evidence, proof };
}

function clock(at: number) {
  return { at, startedAt: at, target: at + 900000, deadline: at + 1800000 };
}

function recoveryFlow(fixture: ReturnType<typeof answerArchive>, retained = true) {
  const { task, node, evidence, proof } = fixture;
  const at = proof.trialStartedAt;
  if (retained)
    task.note({ milestoneTiming: { ...clock(at), phase: 'trial', node: node.id, evidence } });
  const flow = new SupplierTask('correction');
  flow.execution.admit = async () => ({
    capture: {
      ...task.capture,
      project: { ...task.capture.project, milestoneTiming: { targetMinutes: 15, hardMinutes: 30 } },
    },
    goal: 'Archive',
    history: () => task.history(),
    isolatedTrial: task.isolatedTrial,
    record: (event) => task.record(event),
    finish: (outcome) => task.note({ outcome }),
    close() {},
  });
  const plan = task.history().findLast((e) => 'plan' in e)!.plan;
  flow.direction.plan = async () => ({ kind: 'plan', plan });
  return { flow, at };
}

async function requiredCheck(
  t: import('node:test').TestContext,
  { task, node }: ReturnType<typeof answerArchive>,
  exit: number,
) {
  const path = 'checked.txt';
  const edit = {
    path,
    expected: editFingerprint(task.worktree!, task.capture, node.owner, path),
    content: 'refused',
  };
  let replies = 0;
  t.mock.method(task, 'activate', async () => ({
    kind: 'completed',
    edits: replies++ === 0 ? [edit] : [],
    checks: [],
  }));
  const checks = t.mock.method(task, 'check');
  const agent = new Agent(new Architecture());
  const outcome = await steward(agent, task, node, 'implementation', t.signal);
  assert.equal(replies, 2);
  assert.equal(editFingerprint(task.worktree!, task.capture, node.owner, path), edit.expected);
  assert.equal(outcome.kind, exit ? 'repair' : 'completed', JSON.stringify(outcome));
  assert(checks.mock.calls.some((c) => c.arguments[0] === 'node probe.cjs'));
  return outcome;
}

function verifyFrozen(fixture: ReturnType<typeof answerArchive>) {
  const { task, node } = fixture;
  assert.match(JSON.stringify(provisioning(task, node, 'implementation')), /Evidence only/);
  assert(!missingPrediction(task, node, 'implementation'));
  assert(
    missingPrediction(
      task,
      { ...node, criteria: [{ id: 'archive', description: 'Changed' }] },
      'implementation',
    ),
  );
  assert.throws(() => change(task, 'checked.txt', 'forbidden'), /read-only/);
}

function runArchive(flow: SupplierTask, at: number, signal: AbortSignal) {
  return new Workflow(flow).run(
    { directory: '.', goal: 'Archive' },
    { progress() {}, submittedAt: at - 1 },
    signal,
  );
}

async function verifyRewind(fixture: ReturnType<typeof answerArchive>, events: TaskEvent[]) {
  const { task, space, node } = fixture;
  const failure = task
    .observations<{ check?: { status: number; log: string } }>()
    .find((e) => e.check?.status === 1);
  assert(failure?.check?.log && existsSync(failure.check.log));
  const rewind = events.find((e) => 'position' in e && e.repair);
  assert(
    rewind && 'position' in rewind && rewind.repair?.milestone === node.id,
    JSON.stringify(events),
  );
  assert.equal(rewind.position.activities.archive, fixture.proof.activation.index);
  await space.run(async () => {
    assert(missingPrediction(task, node, 'implementation'));
    change(task, 'checked.txt', 'corrected');
  });
}

for (const exit of [0, 1])
  test(
    'EX-11 resumed steward runs its required check before advancement, exit=' + exit,
    { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
    async (t) => {
      const fixture = answerArchive(t, exit);
      const { space } = fixture;
      const { flow, at } = recoveryFlow(fixture);
      const delivery = t.mock.method(flow.delivery, 'integrate');
      let calls = 0;
      flow.agent.execute = async (_, selected, activity) =>
        space.run(async () => {
          assert.equal(activity, fixture.proof.activation.step);
          assert.equal(selected.id, fixture.node.id);
          if (calls++)
            return { kind: 'blocked' as const, reason: 'inspect correction', evidence: [] };
          verifyFrozen(fixture);
          return requiredCheck(t, fixture, exit);
        });
      const result = await runArchive(flow, at, t.signal);
      const events = [...fixture.task.history()];
      assert(events.some((e) => 'recoveredAnswer' in e));
      assert(calls, JSON.stringify(result));
      if (!exit) {
        assert.equal(result.kind, 'merged', JSON.stringify(result));
        return;
      }
      assert.equal(delivery.mock.callCount(), 0);
      assert.equal(calls, 2);
      await verifyRewind(fixture, events);
    },
  );

test('EX-11 ignored local files cannot reach a resumed steward', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const space = openContribution(task, { id: 'audit', owner: 'work' });
  const excludes = join(project.directory, 'ignore');
  writeFileSync(excludes, '.env\n');
  project.git(space.path, 'config', 'core.excludesFile', excludes);
  writeFileSync(join(space.path, '.env'), 'unrecorded');
  assert.throws(() => space.verifiedHead(), /ignored/i);
  let ran = false;
  await assert.rejects(
    space.run(async () => {
      ran = true;
    }),
    /ignored/i,
  );
  assert(!ran);
});

for (const flag of ['--assume-unchanged', '--skip-worktree'])
  test('EX-11 refuse tracked bytes omitted by Git status ' + flag, async (t) => {
    const project = new RecoveredProject(t);
    const space = openContribution(project.task, { id: 'receipt', owner: 'work' });
    assert.equal(space.verifiedHead(), space.head());
    project.git(space.path, 'update-index', flag, 'checked.txt');
    writeFileSync(join(space.path, 'checked.txt'), 'unrecorded');
    assert.equal(project.git(space.path, 'status', '--porcelain'), '');
    assert.throws(() => space.verifiedHead(), /Unrecorded/);
    await assert.rejects(
      space.run(async () => {}),
      /Unrecorded/,
    );
  });

for (const stale of [false, true])
  test(
    'EX-11 a refused attempt can be corrected through Workflow on the original journal, stale clock=' +
      stale,
    async (t) => {
      const fixture = answerArchive(t, 0);
      const { task, proof } = fixture;
      if (stale) {
        const gate = task.history().findLast((e) => 'clarification' in e)!;
        task.note({
          ...gate,
          clarification: {
            ...gate.clarification,
            answer: JSON.stringify({ ...proof, startNewAttempt: true, trialStartedAt: 1 }),
          },
        });
      }
      const { flow, at } = recoveryFlow(fixture, false);
      const run = () => runArchive(flow, at, t.signal);
      assert.equal((await run()).kind, 'failed');
      assert.deepEqual(flow.calls, []);
      task.ask = async () => JSON.stringify({ ...proof, startNewAttempt: true });
      const result = await run();
      assert.equal(flow.calls[0], 'archive/implementation', JSON.stringify(result));
      const clock = task
        .history()
        .findLast((e) => 'milestoneTiming' in e && e.milestoneTiming.phase === 'trial');
      assert(clock && 'milestoneTiming' in clock && clock.milestoneTiming.startedAt === at);
    },
  );

test('EX-11 failed checkout validation preserves the original answer and trial on retry', async (t) => {
  const fixture = answerArchive(t, 0);
  const { task, space } = fixture;
  const { flow, at } = recoveryFlow(fixture);
  const file = join(space.path, 'unrecorded');
  writeFileSync(file, 'unknown');
  assert.equal((await runArchive(flow, at, t.signal)).kind, 'failed');
  assert.deepEqual(flow.calls, []);
  rmSync(file);
  const result = await runArchive(flow, at, t.signal);
  assert.equal(flow.calls[0], 'archive/implementation', JSON.stringify(result));
  const clocks = task
    .history()
    .filter((e) => 'milestoneTiming' in e && e.milestoneTiming.evidence === fixture.evidence);
  assert.equal(clocks.length, 1);
});
