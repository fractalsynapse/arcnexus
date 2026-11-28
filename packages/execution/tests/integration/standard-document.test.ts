import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Context } from 'cordis';
import { Agent } from '../../../agent/src/index.js';
import { architectureFileDataPlugin } from '../../../architecture/src/file-data.js';
import { standardDocumentSource } from '../../../architecture/src/standard-document.js';
import { dataPlugin } from '../../../data/src/index.js';
import { approveStewardBatch, type HostTask } from '../../src/index.js';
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

function confirmFromOwner(t: TestContext, { task, workspace, contract }: AdoptionFixture) {
  t.mock.method(
    task,
    'activate',
    async (...[_agent, selection, input]: Parameters<HostTask['activate']>) => {
      assert.deepEqual(selection, { component: 'service', activity: 'documentation' });
      assert.equal(input.readOnly, true);
      const request = input.assignment as { requestedDraft: { path: string; content: string } };
      assert.deepEqual(request.requestedDraft, { path: contract, content: authored });
      const activation = 'owner-confirmation';
      task.note({
        nativeStarted: {
          ...selection,
          activation,
          assignment: id,
          revision: task.capture.source.revision,
          workspace: git(workspace, 'rev-parse', 'HEAD'),
        },
      });
      task.note({ nativeFinished: { activation } });
      return { kind: 'confirm-draft' };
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
