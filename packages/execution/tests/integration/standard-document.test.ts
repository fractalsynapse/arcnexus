import { recheckStewardActivity } from '../../src/steward.js';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Context } from 'cordis';
import { Agent } from '../../../agent/src/index.js';
import { architectureFileDataPlugin } from '../../../architecture/src/file-data.js';
import { standardDocumentSource } from '../../../architecture/src/standard-document.js';
import { dataPlugin } from '../../../data/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { approveStewardBatch, Execution, type HostTask } from '../../src/index.js';
import { refreshArchitecture } from '../../src/architecture-edits.js';
import { git, gitSource } from '../../src/git.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const id = 'service-guide';
const authored = '# Operator-authored standard\n\nPreserve this exact Markdown.\n';
const signal = new AbortController().signal;

test('the owning steward confirms and separately approves the exact standard Markdown draft', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { task, architecture, workspace, contract } = fixture;
  const { baseline, proposal } = await approveAssignment(fixture);
  const agent = new Agent(architecture);
  confirmFromOwner(t, fixture);
  task.ask = async () => {
    assert.equal(gitSource(workspace, 'HEAD', contract), '# service\n');
    return 'approve';
  };
  await approveStewardBatch(task, agent, { id, owner: 'service', criteria: [], steps: [] }, signal);
  assert.equal(gitSource(workspace, 'HEAD', contract), authored);
  assert.notEqual(git(workspace, 'rev-parse', 'HEAD'), baseline);
  await refreshArchitecture(task, proposal.id, signal);
});

/** Use actual Architect proposal preparation and approval before entering the protected-owner gate. */
async function approveAssignment(fixture: AdoptionFixture) {
  const { task, parent, architecture, workspace, contract } = fixture;
  const baseline = parent.capture.source.revision;
  parent.ask = async () => 'approve';
  const agent = new Agent(architecture);
  const decision = await architecture.propose(agent, parent, undefined, signal, {
    family: 'standards',
    id,
    revision: baseline,
    document: true,
    content: authored,
  });
  assert.equal(decision.kind, 'approved');
  assert.deepEqual(decision.proposal.files, []);
  assert.deepEqual(decision.proposal.requestedDraft, {
    path: contract,
    before: '# service\n',
    content: authored,
  });
  const assignment = decision.proposal.assignments?.[0];
  assert.equal(assignment?.owner, 'service');
  parent.note({ architectureDelivery: decision.proposal.id });
  await refreshArchitecture(task, decision.proposal.id, signal, false);
  assert.equal(git(workspace, 'rev-parse', 'HEAD'), baseline);
  return { baseline, proposal: decision.proposal };
}

function confirmFromOwner(
  t: TestContext,
  { task, workspace, contract }: AdoptionFixture,
  direct = false,
) {
  t.mock.method(
    task,
    'activate',
    async (...[agent, selection, input]: Parameters<HostTask['activate']>) => {
      assert.deepEqual(selection, { component: 'service', activity: 'documentation' });
      assert.ok(input.readOnly && input.protectedDraft);
      agent.prepareRequest(task.capture, selection, input);
      const request = input.assignment as { requestedDraft?: unknown };
      const draft = direct ? undefined : { path: contract, content: authored };
      assert.deepEqual(request.requestedDraft, draft);
      const activation = 'owner-confirmation';
      recordActivation(task, workspace, selection, activation);
      return direct ? contractDraft(contract) : { kind: 'confirm-draft' };
    },
  );
}

test('document reads follow only a captured standard and its own definition history', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { contract, dependent } = fixture;
  const { earlier, unrelated, capture } = retarget(fixture);
  const context = new Context();
  await context.use(dataPlugin(() => true));
  await context.use(architectureFileDataPlugin(async () => capture));
  const scope = { principal: 'operator', project: 'fixture' };
  const read = (definitionRevision?: string) =>
    context.data.invoke(scope, 'standard-documents', 'read', { id, definitionRevision });
  assert.deepEqual(await read(), {
    revision: capture.source.revision,
    entry: { id, path: dependent, editable: true },
    content: '# client\n',
  });
  assert.deepEqual(await read(earlier), {
    revision: earlier,
    entry: { id, path: contract, editable: false },
    content: '# service\n',
  });
  await assert.rejects(read(unrelated), /Standard definition revision unavailable/);
  await assert.rejects(
    context.data.invoke(scope, 'standard-documents', 'read', { id: 'missing' }),
    /Standard unavailable/,
  );
});

test('a renamed standard follows its historical definition to the original document', (t) => {
  const { architecture, workspace, contract } = new AdoptionFixture(t);
  const earlier = architecture.capture(workspace).source.revision;
  const oldPath = '.arc/architecture/standards/' + id + '.yaml';
  const renamed = id + '-new';
  const path = oldPath.replace(id + '.yaml', renamed + '.yaml');
  git(workspace, 'mv', oldPath, path);
  git(workspace, 'commit', '-m', 'Rename the standard definition');
  writeFileSync(join(workspace, path), 'id: ' + renamed + '\ndocument: ' + contract + '\n');
  git(workspace, 'add', path);
  git(workspace, 'commit', '-m', 'Update the renamed standard ID');
  const capture = architecture.capture(workspace);
  const historical = standardDocumentSource(capture, renamed, earlier);
  assert.equal(historical.path, contract);
  assert.equal(historical.source.revision, earlier);
});

/** Give the standard a different document in a later commit without granting arbitrary Git history reads. */
function retarget({ architecture, workspace, dependent }: AdoptionFixture) {
  const earlier = architecture.capture(workspace).source.revision;
  git(workspace, 'commit', '--allow-empty', '-m', 'Distinct intermediate capture');
  const unrelated = architecture.capture(workspace).source.revision;
  const fixturePath = '.arc/architecture/standards/' + id + '.yaml';
  writeFileSync(join(workspace, fixturePath), 'id: ' + id + '\ndocument: ' + dependent + '\n');
  git(workspace, 'add', fixturePath);
  git(workspace, 'commit', '-m', 'Change the standard’s linked document');
  const capture = architecture.capture(workspace);
  return { earlier, unrelated, capture };
}

test('a Director contract request reaches separate owner review without a guide assignment', async (t) => {
  const fixture = new AdoptionFixture(t);
  fixture.controlAvailability(t);
  const { task, architecture, workspace, contract } = fixture;
  const milestone = contractMilestone(fixture);
  const agent = new Agent(architecture);
  const base = git(workspace, 'rev-parse', 'HEAD');
  task.ask = async () => {
    assert.equal(git(workspace, 'rev-parse', 'HEAD'), base);
    return 'approve';
  };
  confirmFromOwner(t, fixture, true);
  await approveStewardBatch(task, agent, milestone, signal);
  assert.equal(gitSource(workspace, 'HEAD', contract), authored);
  const applied = git(workspace, 'rev-parse', 'HEAD');
  assert.equal(task.capture.source.revision, applied);
  await approveStewardBatch(task, agent, milestone, signal);
  assert.equal(git(workspace, 'rev-parse', 'HEAD'), applied);
  await recoverSupplier(t, fixture, applied);
});

async function recoverSupplier(t: TestContext, fixture: AdoptionFixture, applied: string) {
  const { task, workspace } = fixture;
  await fixture.commitImplementation('src/service.txt', signal);
  await fixture.commitImplementation('src/supplier.txt', signal);
  const adoptions = () =>
    task
      .observations<{ architectureAdoption?: { revision: string } }>()
      .findLast((e) => e.architectureAdoption)!.architectureAdoption!;
  task.note({
    architectureAdoption: { ...adoptions(), revision: git(workspace, 'rev-parse', 'HEAD') },
  });
  await restart(t, fixture);
  assert.equal(adoptions().revision, applied);
  assert.equal(task.capture.source.revision, applied);
}

function contractDraft(path: string) {
  return {
    purpose: 'Clarify service',
    changes: [{ path, content: authored }],
    implementation: [],
    consequences: [],
  };
}

function contractMilestone(
  { task, contract }: AdoptionFixture,
  catalogPaths?: string[],
  contribution?: string,
) {
  const milestone = {
    id: catalogPaths ? 'catalog' : id,
    owner: catalogPaths ? 'architecture' : 'service',
    intent: 'Review service scope',
    contribution,
    ...(catalogPaths ? { catalogPaths } : { contract }),
    criteria: [],
    steps: [],
    dependsOn: [],
  };
  task.note({
    plan: {
      focus: {
        purpose: 'Clarify service',
        objectives: ['Review scope'],
        constraints: ['No new grants'],
      },
      milestones: [
        ...(task.history().findLast((e) => 'plan' in e)?.plan.milestones ?? []),
        milestone,
      ],
    },
  });
  return milestone;
}

test('refusing a Director-requested contract leaves the checkpoint and authority intact', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { task, architecture, workspace } = fixture;
  const milestone = contractMilestone(fixture);
  const agent = new Agent(architecture);
  const base = task.capture.source.revision;
  confirmFromOwner(t, fixture, true);
  task.ask = async () => 'skip';
  await assert.rejects(approveStewardBatch(task, agent, milestone, signal), /declined/);
  assert.equal(task.capture.source.revision, base);
  assert.equal(git(workspace, 'rev-parse', 'HEAD'), base);
  await assert.rejects(
    approveStewardBatch(task, agent, { ...milestone, contract: fixture.dependent }, signal),
    /Unbound/,
  );
});

test('isolated command grant review requires an explicit decision', async (t) => {
  const fixture = new AdoptionFixture(t);
  bindLocal(fixture);
  const { task, architecture, workspace } = fixture;
  const path = '.arc/architecture/components/architecture.yaml';
  const milestone = contractMilestone(fixture, [path]);
  catalogReplies(t, fixture, path, milestone.intent, [
    'shell: {}',
    'shell: {commands: [npm test]}',
  ]);
  const head = git(workspace, 'rev-parse', 'HEAD');
  task.ask = async () => 'skip';
  await assert.rejects(
    approveStewardBatch(task, new Agent(architecture), milestone, signal),
    /declined/,
  );
  assert.equal(git(workspace, 'rev-parse', 'HEAD'), head);
  assert(!task.observations<object>().some((event) => 'localArchitecture' in event));
});

test('catalog review corrects whole-file drafts before asking for a decision', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { task, architecture, workspace } = fixture;
  const path = '.arc/architecture/components/architecture.yaml';
  const milestone = contractMilestone(fixture, [path]);
  const replies = catalogReplies(t, fixture, path, milestone.intent);
  task.ask = async () => {
    assert.deepEqual([...replies], ['first', 'corrected']);
    return 'skip';
  };
  await assert.rejects(
    approveStewardBatch(task, new Agent(architecture), milestone, signal),
    /declined/,
  );
  assert.equal(git(workspace, 'status', '--porcelain'), '');
});

function recordActivation(
  task: HostTask,
  workspace: string,
  selection: Parameters<HostTask['activate']>[1],
  activation: string,
) {
  task.note({
    nativeStarted: {
      ...selection,
      activation,
      assignment: selection.component === 'architecture' ? 'catalog' : id,
      revision: task.capture.source.revision,
      workspace: git(workspace, 'rev-parse', 'HEAD'),
    },
  });
  task.note({ nativeFinished: { activation } });
}

interface CatalogPrompt {
  feedback?: string;
  response: { changes: { expected: string }[] };
}

function catalogReplies(
  t: TestContext,
  { task, workspace }: AdoptionFixture,
  path: string,
  purpose: string,
  [before, after]: [string, string] = ['Maintain approved guides', 'Maintain reviewed guides'],
) {
  const original = gitSource(workspace, 'HEAD', path);
  const replies = new Set<string>();
  t.mock.method(
    task,
    'activate',
    async (...[agent, selection, input]: Parameters<HostTask['activate']>) => {
      agent.prepareRequest(task.capture, selection, input);
      const { feedback, response } = input.assignment as CatalogPrompt;
      const activation = feedback ? 'corrected' : 'first';
      assert(!replies.has(activation));
      replies.add(activation);
      recordActivation(task, workspace, selection, activation);
      if (feedback) assert.match(feedback, /transform/);
      const change = feedback
        ? { expected: response.changes[0]!.expected, transform: { replace: [{ before, after }] } }
        : { content: original.replace(before, after) };
      const draft = { purpose, consequences: [], implementation: [] };
      return { ...draft, changes: [{ path, ...change }] };
    },
  );
  return replies;
}

test('an earlier contract resumes under the separately adopted catalog and rejects later drift', async (t) => {
  const fixture = new AdoptionFixture(t);
  fixture.controlAvailability(t);
  const { task, architecture, workspace } = fixture;
  const agent = new Agent(architecture);
  task.ask = async () => 'approve';
  const earlier = contractMilestone(fixture);
  confirmFromOwner(t, fixture, true);
  await approveStewardBatch(task, agent, earlier, signal);
  const path = '.arc/architecture/components/architecture.yaml';
  const catalog = contractMilestone(fixture, [path]);
  catalogReplies(t, fixture, path, catalog.intent);
  await approveStewardBatch(task, agent, catalog, signal);
  const revision = task.capture.source.revision;
  await fixture.commitImplementation('src/service.txt', signal);
  await restart(t, fixture);
  const adopted = task.capture;
  assert.equal(adopted.source.revision, revision);
  await approveStewardBatch(task, agent, earlier, signal);
  assert.equal(task.capture, adopted);
  writeFileSync(join(workspace, path), gitSource(workspace, 'HEAD', path) + '\n');
  git(workspace, 'commit', '-am', 'Unreviewed catalog mutation');
  await assert.rejects(approveStewardBatch(task, agent, earlier, signal), /contents changed/);
  assert.equal(task.capture, adopted);
});

async function restart(t: TestContext, { task, architecture }: AdoptionFixture) {
  task.capture = task.config.capture;
  t.mock.method(task, 'setupWorkspace', async () => {});
  const execution = new Execution(
    architecture,
    new Coordination(task.config.storage),
    task.config.storage,
  );
  await execution.prepare(task, '10', signal);
}

test('isolated steward applies a bound contract without a human answer and refuses destination drift', async (t) => {
  const fixture = new AdoptionFixture(t);
  fixture.controlAvailability(t);
  bindLocal(fixture);
  const { task, architecture, workspace, contract } = fixture;
  const milestone = contractMilestone(fixture);
  task.ask = async () => assert.fail('Unexpected local approval prompt');
  confirmFromOwner(t, fixture, true);
  const agent = new Agent(architecture);
  await approveStewardBatch(task, agent, milestone, signal);
  assert.equal(gitSource(workspace, 'HEAD', contract), authored);
  assert.equal(task.observations<object>().filter((e) => 'localArchitecture' in e).length, 1);
  assert.doesNotMatch(
    gitSource(workspace, 'HEAD', 'registry.yaml'),
    /human-reviewed|foreground human approval/,
  );
  git(workspace, 'remote', 'set-url', '--push', 'origin', 'https://github.com/example/shared.git');
  const event = task
    .observations<{ localArchitecture?: { id: string } }>()
    .find((e) => e.localArchitecture)!;
  await assert.rejects(refreshArchitecture(task, event.localArchitecture!.id, signal), /isolation/);
});

/** Bind the real fixture to a disposable bare destination. */
function bindLocal(fixture: AdoptionFixture) {
  const { task, architecture, workspace, root } = fixture;
  const repository = join(root, 'staging.git');
  git(workspace, 'init', '--bare', repository);
  const remote = 'file://' + repository;
  git(workspace, 'remote', 'set-url', 'origin', remote);
  const file = '.arc/architecture/project.yaml';
  writeFileSync(
    join(workspace, file),
    gitSource(workspace, 'HEAD', file).replace(task.capture.source.remote, remote),
  );
  git(workspace, 'commit', '-am', 'Bind disposable staging');
  task.capture = task.config.capture = architecture.capture(workspace);
  Object.assign(task.config, {
    localExploration: { remote, directory: workspace, storage: task.config.storage },
  });
}

test('a protected amendment uses only its captured policy until the actual tree diverges', async (t) => {
  const fixture = new AdoptionFixture(t, 'amendment');
  fixture.controlAvailability(t);
  const { task, architecture, workspace } = fixture;
  const node = contractMilestone(fixture, undefined, 'clarify');
  task.ask = async () => 'approve';
  confirmFromOwner(t, fixture, true);
  await approveStewardBatch(task, new Agent(architecture), node, signal);
  const observed: string[] = [];
  const original = task.check.bind(task);
  t.mock.method(task, 'check', async (...args: Parameters<typeof task.check>) => {
    observed.push(args[0]);
    if (process.env.ARCNEXUS_NATIVE_TESTS === '1' && args[0] === 'cat registry.yaml')
      return original(...args);
    return { id: args[0], status: 0, log: 'checked' };
  });
  const recheck = async (assignment: typeof node, expected: string[]) => {
    assert.equal(await recheckStewardActivity(task, assignment, 'review', signal), undefined);
    assert.deepEqual(observed.splice(0), expected);
  };
  await recheck(node, ['cat registry.yaml']);
  await recheck({ ...node, contribution: undefined }, ['cat src/service.txt']);
  await recheck({ ...node, id: 'unrelated' }, ['cat src/service.txt']);
  writeFileSync(join(workspace, 'src/new.ts'), 'export {};');
  await recheck(node, ['cat src/service.txt']);
  git(workspace, 'add', 'src/new.ts');
  git(workspace, 'commit', '-m', 'mixed contribution');
  await recheck(node, ['cat src/service.txt']);
});
