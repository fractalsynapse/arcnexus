import assert from 'node:assert/strict';
import test from 'node:test';
import { Journal } from '../../src/index.js';
import { workflowRequest } from '../../../commands/src/index.js';
import { url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';
import { claimed, digest, assertRefused } from '../fixtures/root-fence.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

const detail = '  quoted "value"\nbackslash \\ café\t\r\b\f\u0001';
const definitions = {
  components: {
    id: 'sample',
    purpose: detail,
    owns: ['packages/sample'],
    activityFlow: { sequence: [], requested: [] },
    activities: {},
  },
  operations: { id: 'sample', category: 'project-tool', purpose: detail },
  roles: { id: 'sample', purpose: detail },
  standards: { id: 'sample', document: 'docs/sample.md', purpose: detail },
  'execution-profiles': {
    id: 'sample',
    model: 'gpt-6.1-sol',
    reasoning: 'medium',
    webSearch: 'live',
    operationCategories: ['project-tool'],
    purpose: detail,
  },
};

/** Supply every validated architecture draft variant with deliberately permuted input keys. */
function variants(revision: string) {
  const files = Object.entries(definitions).map(([family, definition]) => ({
    command: 'architecture_update',
    draft: { content: JSON.stringify(definition), revision, id: 'sample', family },
  }));
  return [
    ...files,
    {
      command: 'architecture_update',
      draft: {
        content: detail,
        document: true,
        revision,
        id: 'sample',
        family: 'standards',
      },
    },
    ...[[], ['docs/z-last', 'docs/a-first']].map((directories) => ({
      command: 'architecture_update',
      documentation: { directories, revision },
    })),
  ];
}

/** Derive the root exactly as Workflow.update does from the reparsed public command. */
function rootInput(input: unknown) {
  const request = workflowRequest.parse(input);
  assert(request.command === 'architecture_update');
  const draft = request.draft ?? request.documentation;
  assert(draft);
  return {
    draft,
    goal:
      'family' in draft
        ? 'Edit architecture file ' + draft.id
        : 'Update project documentation directories',
    scope: 'architecture:update:' + digest(JSON.stringify(draft)),
  };
}

/** Reject altered full payloads and leave the receipt unbound after each refused root. */
async function refuseChanges(
  state: Awaited<ReturnType<typeof claimed>>,
  original: ReturnType<typeof rootInput>,
) {
  const draft = original.draft;
  const changes = [
    { ...draft, revision: 'c'.repeat(draft.revision.length) },
    'content' in draft
      ? { ...draft, content: draft.content + '\nchanged' }
      : { ...draft, directories: [...draft.directories, 'docs/additional'] },
  ];
  for (const changed of changes) {
    const scope = JSON.stringify([
      state.id,
      'architecture:update:' + digest(JSON.stringify(changed)),
    ]);
    assertRefused(() => state.coordination.admit(state.project, original.goal, true, scope, true));
    assert.equal((await state.requests.read(state.caller, state.id)).execution, null);
  }
}

for (const revision of ['a'.repeat(40), 'b'.repeat(64)]) {
  for (const [index, input] of variants(revision).entries()) {
    test(
      'architecture draft ' + index + ' revision=' + revision.length + ' fences JSONB payload',
      { skip: !url },
      async (t) => {
        const original = rootInput(input);
        const state = await claimed(t, input);
        const receipt = await state.requests.read(state.caller, state.id);
        const saved = rootInput(receipt.request);
        assert.deepEqual(saved, original);
        assert.equal(receipt.revision, 'captured');
        await refuseChanges(state, saved);
        const scope = JSON.stringify([state.id, saved.scope]);
        const root = state.coordination.admit(state.project, saved.goal, true, scope, true);
        assert(root instanceof Journal);
        t.after(() => root.close());
        assert.equal((await state.requests.read(state.caller, state.id)).execution, root.taskID);
        root.close();
        await state.requests.recover(state.owner, () => true);
        assert.equal((await state.requests.claim(state.owner))?.id, state.id);
        const resumed = state.coordination.admit(state.project, saved.goal, true, scope, true);
        assert(resumed instanceof Journal);
        t.after(() => resumed.close());
        assert.equal(resumed.taskID, root.taskID);
        assert.notEqual(resumed.run, root.run);
      },
    );
  }
}
