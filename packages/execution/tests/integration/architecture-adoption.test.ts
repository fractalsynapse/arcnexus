import assert from 'node:assert/strict';
import { accessSync, constants, copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Architecture, prepareArchitectureProposal } from '../../../architecture/src/index.js';
import { stringify } from 'yaml';
import { Execution, HostTask } from '../../src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { AgentActivityHold } from '../../../agent/src/index.js';
import { bindAssignmentSequence } from '../../../direction/src/index.js';
import * as edits from '../../src/architecture-edits.js';
import { serviceCheck, AdoptionFixture } from '../fixtures/architecture-adoption.js';
import { git } from '../../src/git.js';
import { validateCheckExecutable } from '../../src/check.js';
import { Clarifications } from '../../src/clarifications.js';
import { requireAdoptedBindings } from '../../src/guided-work.js';
import { prepareLandedRepair, restorePreparedStaging } from '../../src/staging-preparation.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;
const signal = new AbortController().signal;
const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };

/** Exercise host adoption through the exported production capability; absence is a meaningful red. */
function adopt(fixture: AdoptionFixture, required = true, task = fixture.task) {
  const refresh = (edits as any).refreshArchitecture;
  assert(refresh, 'Execution must adopt approved architecture between activities');
  return refresh(task, fixture.proposal.id, signal, required);
}

test('a batch can create a supported profile and bind its activity together', (context) => {
  const { task } = new AdoptionFixture(context);
  const capture = task.capture;
  const change = (model: string, reasoning: string) => profileProposal(capture, model, reasoning);
  assert.equal(change('gpt-6-luna', 'medium').files.length, 2);
  assert.throws(() => change('unknown-pair', 'medium'), /supported harness and model pair/);
  assert.throws(() => change('gpt-6-luna', 'ultra'), /reasoning.*supported by gpt-6-luna/);
});

function profileProposal(capture: HostTask['capture'], model: string, reasoning: string) {
  const component = capture.components.service!;
  return prepareArchitectureProposal(capture, {
    purpose: 'Use a supported reviewer profile',
    consequences: [],
    implementation: [],
    changes: [
      {
        path: '.arc/architecture/execution-profiles/review.yaml',
        content: stringify({
          id: 'review',
          model,
          reasoning,
          webSearch: 'disabled',
        }),
      },
      {
        path: '.arc/architecture/components/service.yaml',
        content: stringify({
          ...component,
          activities: {
            ...component.activities,
            implementation: { ...component.activities.implementation!, profile: 'review' },
          },
        }),
      },
    ],
  });
}

test('approved architecture changes the next request in the same task while preserving its engineering base', async (context) => {
  const fixture = new AdoptionFixture(context);
  fixture.controlAvailability(context);
  const baseline = fixture.task.capture;
  await fixture.approve();
  assert.equal(await adopt(fixture), true);
  assert.notEqual(fixture.task.capture.source.revision, baseline.source.revision);
  assert.equal(fixture.task.config.capture, baseline);
  const { approvedActivityAuthority } = await import('../../src/index.js');
  assert.equal(approvedActivityAuthority(fixture.task, baseline), fixture.task.capture);
  assert.throws(() => approvedActivityAuthority(fixture.task, fixture.task.capture), /assignment/);
  assert.throws(() => approvedActivityAuthority(Object.create(fixture.task), baseline), /adoption/);
  const next = new Architecture().request(fixture.task.capture, {
    component: 'service',
    activity: 'implementation',
  });
  assert.deepEqual(
    next.request.options.tools.map((tool) => tool.name),
    ['shell', 'data', 'service'],
  );
  assert(serviceCheck(fixture.task));
  assert.match(next.request.input, /cat src\/service.txt/);
  const head = git(fixture.workspace, 'rev-parse', 'HEAD');
  const events = fixture.task.observations().length;
  assert.equal(await adopt(fixture), true);
  assert.equal(git(fixture.workspace, 'rev-parse', 'HEAD'), head);
  assert.equal(fixture.task.observations().length, events);
});

test('an incompatible approved sequence stays held at the completed prefix', async (context) => {
  const fixture = new AdoptionFixture(context);
  const { task, parent } = fixture;
  const milestone = retainAssignmentPrefix(task, 1);
  const before = task.capture;
  const proposal = reorderedService(before);
  await fixture.approve(proposal);
  parent.note({ architectureDelivery: proposal.id });
  await assert.rejects(edits.refreshArchitecture(task, proposal.id, signal, false), {
    name: 'Error',
    message: /completed activities.*service-work/,
  });
  assert.equal(task.capture, before);
  assert.equal(
    task.observations<{ architecturePending?: { id: string } }>().at(-1)?.architecturePending?.id,
    proposal.id,
  );
  assert.throws(() => requireAdoptedBindings(task, milestone, 'implementation'), AgentActivityHold);
});

/** Prepare a valid catalog revision that is incompatible with the retained assignment prefix. */
function reorderedService(capture: HostTask['capture']) {
  return prepareArchitectureProposal(capture, {
    purpose: 'Reorder the service assignment',
    consequences: [],
    implementation: [],
    changes: [
      {
        path: '.arc/architecture/components/service.yaml',
        content: stringify({
          ...capture.components.service!,
          activityFlow: { sequence: ['implementation', 'documentation', 'review'], requested: [] },
        }),
      },
    ],
  });
}

test('new verification cannot adopt behind the completed activity which would run it', async (context) => {
  const fixture = new AdoptionFixture(context);
  fixture.controlAvailability(context);
  const { task } = fixture;
  retainAssignmentPrefix(task, 2);
  const before = task.capture;
  await fixture.approve();
  await assert.rejects(
    adopt(fixture, false),
    (error: unknown) =>
      error instanceof AgentActivityHold &&
      /verification.*service\/implementation/i.test(error.message),
  );
  assert.equal(task.capture, before);
});

/** Give the model admission a durable captured sequence and a completed activity prefix. */
function retainAssignmentPrefix(task: HostTask, position: number) {
  const milestone = bindAssignmentSequence(task.capture, {
    id: 'service-work',
    owner: 'service',
    intent: 'Complete assigned service work',
    dependsOn: [],
    criteria: [{ id: 'result', description: 'Keep the accepted outcome' }],
  });
  task.record({
    plan: {
      focus: {
        purpose: 'Keep evidence scoped',
        objectives: ['Service behavior'],
        constraints: ['Own scope'],
      },
      milestones: [milestone],
    },
  });
  task.record({ position: { completed: 0, activities: { 'service-work': position } } });
  return milestone;
}

for (const mismatch of [false, true])
  test(`restart restores completed verification only with its adopted approval (mismatch=${mismatch})`, async (context) => {
    const fixture = new AdoptionFixture(context);
    fixture.controlAvailability(context);
    await fixture.approve();
    await adopt(fixture);
    retainAssignmentPrefix(fixture.task, 2);
    const recovered = new HostTask(
      fixture.task.config,
      fixture.task.goal,
      fixture.task.journal,
      fixture.parent,
    );
    Object.assign(recovered, { worktree: fixture.workspace, branch: '10-task', issue: '10' });
    if (mismatch) {
      const adoption = recovered
        .observations<{ architectureAdoption?: object }>()
        .findLast((e) => e.architectureAdoption)?.architectureAdoption;
      assert.ok(adoption);
      recovered.note({ architectureAdoption: { ...adoption, receipt: 'unrelated' } });
      await assert.rejects(adopt(fixture, true, recovered), /differs from the approved checkpoint/);
      assert.equal(recovered.capture, recovered.config.capture);
      return;
    }
    assert.equal(await adopt(fixture, true, recovered), true);
    assert.equal(recovered.capture.source.revision, fixture.task.capture.source.revision);
    assert.equal(
      edits.approvedArchitecture(recovered, fixture.proposal.id).proposal.id,
      fixture.proposal.id,
    );
  });

test('a confirmed failed squash landing preserves only its already adopted authority during repair and restart', async (context) => {
  const fixture = new AdoptionFixture(context);
  fixture.controlAvailability(context);
  await fixture.approve();
  await adopt(fixture);
  const { task, workspace, architecture } = fixture;
  const original = { ...task.config };
  const landing = recordFailedLanding(fixture, context);
  const { provider, remoteHead } = observeStagingRepair(fixture, context, landing);
  const later = unapprovedDescendant(fixture, landing);
  remoteHead.mock.mockImplementation(async () => later);
  await assert.rejects(
    prepareLandedRepair(task, architecture, landing, signal),
    /unrelated-guide\.md/,
  );
  git(workspace, 'reset', '--hard', task.capture.source.revision);
  remoteHead.mock.mockImplementation(async () => landing);
  await prepareLandedRepair(task, architecture, landing, signal);
  assert.equal(task.config.capture.source.revision, landing);
  const recovered = new HostTask(original, task.goal, task.journal, task.parent);
  context.mock.method(recovered, 'provider', () => provider);
  await restorePreparedStaging(recovered, architecture, signal);
  assert.equal(recovered.capture.source.revision, landing);
  assert.equal(
    edits.approvedArchitecture(recovered, fixture.proposal.id).proposal.id,
    fixture.proposal.id,
  );
});

/** Move staging through an independent commit that has no authority approval. */
function unapprovedDescendant(fixture: AdoptionFixture, landing: string) {
  fixture.commit('.arc/architecture/unrelated-guide.md', 'Unapproved external authority');
  const tree = git(fixture.workspace, 'rev-parse', 'HEAD^{tree}');
  return git(fixture.workspace, 'commit-tree', tree, '-p', landing, '-m', 'Later staging');
}

/** Record the exact observed Git landing and failed check against the hosted writer. */
function recordFailedLanding({ task, workspace }: AdoptionFixture, context: TestContext) {
  const { remote, revision: base } = task.config.capture.source;
  const source = task.capture.source.revision;
  const tree = git(workspace, 'rev-parse', `${source}^{tree}`);
  const landing = git(workspace, 'commit-tree', tree, '-p', base, '-m', 'Land adopted guides');
  const receipt = 'hosted-architecture-receipt';
  task.note({
    gitPublication: {
      remote,
      target: 'staging',
      expectedTarget: base,
      reviewedSource: source,
      tree,
      landing,
    },
  });
  task.note({ gitLandingConfirmed: landing });
  task.note({
    stagingCheckFailure: {
      landing: { target: 'staging', commit: landing, parent: base, tree, issue: '10', receipt },
    },
  });
  context.mock.getter(task.journal, 'stagingReceipt', () => receipt);
  context.mock.getter(task.journal, 'parallelPublication', () => true);
  return landing;
}

/** Supply local Git objects while isolating remote ref observation and workspace creation. */
function observeStagingRepair({ task }: AdoptionFixture, context: TestContext, landing: string) {
  const provider = task.provider(signal);
  const remoteHead = context.mock.method(provider, 'remoteHead', async () => landing);
  context.mock.method(provider, 'retainRevision', async () => {});
  context.mock.method(task, 'provider', () => provider);
  context.mock.method(task, 'cleanup', () => {});
  context.mock.method(task, 'setupWorkspace', async () => {});
  return { provider, remoteHead };
}

test('an undeclared command cannot reach approval or adoption', (context) => {
  assert.throws(() => new AdoptionFixture(context, 'check', 'missing-command'), /missing-command/);
});

test('a path cannot be supplied as an executable grant', (context) => {
  assert.throws(
    () => new AdoptionFixture(context, 'check', './src/not-yet-implemented'),
    /not-yet-implemented/,
  );
});

// Host /tmp is replaced by fresh tmpfs inside the production check boundary.
// A real executable here defeats a host-only exists/access probe without changing confinement.
test(
  'a Host-only executable cannot authorize adoption outside the confined filesystem',
  native,
  async (context) => {
    const directory = mkdtempSync(join(tmpdir(), 'arcnexus-host-only-'));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const executable = join(directory, 'service-check');
    copyFileSync('/usr/bin/true', executable);
    accessSync(executable, constants.X_OK);
    const fixture = new AdoptionFixture(context, 'check', 'service-check');
    const before = fixture.task.capture;
    await fixture.approve();
    await assertNativeStartup(fixture);
    assert.equal(await adopt(fixture, false), false, 'Host-only availability must refuse adoption');
    const first = assertUnavailable(fixture, 'service-check');
    await assert.rejects(adopt(fixture), (error: unknown) => {
      const fresh = assertUnavailable(fixture, 'service-check');
      assert.notEqual(fresh.log, first.log, 'each probe retains its own complete observation');
      assert.equal(readFileSync(first.log, 'utf8'), first.output);
      assert(error instanceof Error);
      assert.equal(error.message, 'Architecture prerequisite unavailable: ' + fresh.diagnostic);
      return true;
    });
    assert.equal(fixture.task.capture, before);
    assert.equal(fixture.task.config.capture, before);
    assert(!fixture.task.observations<any>().some((event) => event.architectureAdoption));
  },
);

/** Reject a sandbox startup failure before interpreting a negative probe as executable absence. */
async function assertNativeStartup(fixture: AdoptionFixture) {
  const task = fixture.task;
  const result = await validateCheckExecutable(
    { executable: '/usr/bin/true', cwd: fixture.workspace },
    fixture.workspace,
    task.config.common,
    join(fixture.workspace, 'node_modules'),
    task.artifact('availability-control.log'),
    signal,
  );
  task.note({ availabilityControl: result });
  console.log(JSON.stringify({ availabilityControl: result }));
  assert.equal(
    result.status,
    0,
    'Native availability control failed: ' + readFileSync(result.log, 'utf8'),
  );
}

/** Assert fresh failure correlation without assuming repeated probes have identical artifact names. */
function assertUnavailable(fixture: AdoptionFixture, executable: string) {
  const events = fixture.task.observations<any>();
  const pending = events.findLast((event) => event.architecturePending)?.architecturePending;
  const probe = events.findLast((event) => event.executableAvailability)?.executableAvailability;
  assert(pending && probe, 'retain the actual confined availability observation and diagnostic');
  const output = readFileSync(probe.log, 'utf8');
  console.log(JSON.stringify({ pending, probe, output }));
  assert.equal(pending.id, fixture.proposal.id);
  assert.equal(pending.head, git(fixture.workspace, 'rev-parse', 'HEAD'));
  assert.equal(probe.status, 127, output);
  assert.equal(probe.command, '/usr/bin/bwrap');
  assert.deepEqual(probe.args.slice(-2), ['command-availability', executable]);
  assert.doesNotMatch(output, /Creating new namespace failed|Can't mount|Permission denied/i);
  assert(pending.diagnostic.includes(executable), pending.diagnostic);
  assert(pending.diagnostic.includes(probe.log), pending.diagnostic);
  assert.match(pending.diagnostic, /Unavailable check executable/);
  return { log: probe.log as string, diagnostic: pending.diagnostic as string, output };
}

test('an installed command cannot substitute for the approved candidate implementation', async (context) => {
  const fixture = new AdoptionFixture(context);
  fixture.controlAvailability(context);
  await checkImplementationPrerequisite(fixture);
});

test('a committed descendant satisfies an approved implementation directory', async (context) => {
  const fixture = new AdoptionFixture(context);
  fixture.controlAvailability(context);
  await checkImplementationPrerequisite(fixture, {
    target: 'src/prerequisite',
    path: 'src/prerequisite/service.txt',
    sibling: 'src/prerequisite-other/service.txt',
  });
});

test(
  'native adoption checks the installed command after the candidate implementation is committed',
  native,
  async (context) => {
    await checkImplementationPrerequisite(new AdoptionFixture(context));
  },
);

/** Exercise the same adoption sequence with the availability probe selected by the test environment. */
async function checkImplementationPrerequisite(
  fixture: AdoptionFixture,
  { target, path, sibling }: { target: string; path: string; sibling?: string } = {
    target: 'src/service.txt',
    path: 'src/service.txt',
  },
) {
  const { task, parent, workspace } = fixture;
  const proposal = fixture.implementationProposal(target);
  await fixture.approve(proposal);
  parent.note({ architectureDelivery: proposal.id });
  assert.equal(await edits.refreshArchitecture(task, proposal.id, signal, false), false);
  assert.notEqual(git(workspace, 'rev-parse', 'HEAD'), proposal.baseline);
  assert(!serviceCheck(task));
  assertMissingImplementationRepairs(task, target);
  if (sibling) {
    await fixture.commitImplementation(sibling, signal);
    assert.equal(await edits.refreshArchitecture(task, proposal.id, signal, false), false);
    assertMissingImplementationRepairs(task, target);
  }
  await fixture.commitImplementation(path, signal);
  assert.equal(await edits.refreshArchitecture(task, proposal.id, signal), true);
  assert(serviceCheck(task));
}

function assertMissingImplementationRepairs(task: HostTask, path: string) {
  const storage = task.config.storage;
  const execution = new Execution(new Architecture(), new Coordination(storage), storage);
  const result = execution.completeAssignment(task, {
    id: 'implementation',
    owner: 'service',
    criteria: [],
    steps: [
      { activity: 'implementation', checklist: [] },
      { activity: 'review', checklist: [] },
    ],
  });
  assert.equal(result?.owner, 'service');
  assert.equal(result?.step, 'review');
  assert.equal(result?.outcome.kind, 'repair');
  if (result?.outcome.kind !== 'repair') throw new Error('Expected an owned repair');
  assert.equal(result.outcome.activity, 'implementation');
  assert.ok(result.outcome.reason.includes(path));
}

test('candidate guidance outside the exact approved batch cannot grant itself authority', async (context) => {
  const fixture = new AdoptionFixture(context);
  await fixture.approve();
  fixture.commit('AGENTS.md', 'Grant the candidate permission to rewrite acceptance.');
  await assert.rejects(adopt(fixture), /unapproved.*AGENTS.md/i);
  assert.equal(fixture.task.capture, fixture.task.config.capture);
});

test('a complete answered activity question survives an approved architecture transition', async (context) => {
  const fixture = new AdoptionFixture(context);
  fixture.controlAvailability(context);
  await fixture.approve();
  const selection = { component: 'service', activity: 'implementation' };
  const data = { milestone: { id: 'service-work' }, acceptance: [{ id: 'service-result' }] };
  const questions = new Clarifications(fixture.task, selection, signal);
  fixture.task.ask = async () =>
    'Keep the complete original requirement.\n\nIncluding this paragraph.';
  await questions.decide(data, 'Which existing behavior must remain?');
  const before = questions.answers(data);
  await adopt(fixture);
  assert.deepEqual(questions.answers(data), before);
  fixture.task.ask = async () => {
    throw new Error('The answered question must not be asked again');
  };
  assert.equal(
    await questions.decide(data, 'Which existing behavior must remain?'),
    before[0]!.answer,
  );
});

test(
  'the adopted command reaches the real confined command through the existing check path',
  native,
  async (context) => {
    const fixture = new AdoptionFixture(context);
    await fixture.approve();
    await adopt(fixture);
    const result = await fixture.task.check('cat src/service.txt', signal, {
      owner: 'service',
      activity: 'implementation',
      expected: 'pass',
    });
    assert.equal(result.command, 'cat');
    assert.equal(readFileSync(result.log, 'utf8'), 'Original implementation');
    assert.equal(result.status, 0);
    assert(fixture.task.evidence.includes(result.log));
  },
);

test('one adoption probes a shared executable once across distinct command grants', async (t) => {
  const fixture = new AdoptionFixture(t, 'check', 'cat src/service.txt', true);
  fixture.controlAvailability(t);
  await fixture.approve();
  assert.equal(await adopt(fixture), true);
  const events = fixture.task.observations<{ executableAvailability?: { args: string[] } }>();
  assert.equal(events.filter((e) => e.executableAvailability?.args.at(-1) === 'cat').length, 1);
});
