import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'yaml';
import {
  Architecture,
  queryRepository,
  requestedActivity,
  stewardSelection,
  type Capture,
} from '../../src/index.js';
import { researchReportSchema } from '../../src/research.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const actingPurpose = 'Acting purpose with complete detail. '.repeat(200);
const instructions = 'Selected instructions with complete detail. '.repeat(200);
const foreignPurpose = 'Foreign purpose that must remain outside the index. '.repeat(200);
const foreignInstruction = 'Foreign activity instructions must remain outside the index.';
const activity = {
  role: 'designer',
  profile: 'standard',
  instructions,
  operations: ['read'],
  standards: [],
};

const capture: Capture = {
  source: {
    root: '/generic',
    revision: 'generic-revision',
    remote: 'https://example.com/generic.git',
    paths: [],
    read: (path: string) => {
      throw new Error(`Unexpected source read: ${path}`);
    },
  },
  project: {
    id: 'generic',
    remote: 'https://example.com/generic.git',
    contractRegistry: 'contracts.yaml',
    planTemplate: 'plan.md',
    director: { component: 'other', activity: 'direct' },
    verifier: { component: 'plain', activity: 'review' },
  },
  components: {
    acting: {
      id: 'acting',
      purpose: actingPurpose,
      owns: ['acting'],
      activities: { work: activity },
    },
    other: {
      id: 'other',
      purpose: foreignPurpose,
      summary: 'A deliberately authored summary.',
      owns: ['other'],
      activities: { direct: { ...activity, instructions: foreignInstruction } },
    },
    plain: {
      id: 'plain',
      purpose: 'Another private purpose.',
      owns: ['plain'],
      activities: { review: activity },
    },
  },
  roles: {
    designer: { id: 'designer', purpose: 'Design', responsibilities: [], instructions: [] },
  },
  profiles: {
    standard: {
      id: 'standard',
      model: 'model',
      reasoning: 'high',
      webSearch: 'disabled',
      operationCategories: ['read'],
    },
  },
  operations: { read: { id: 'read', category: 'read' } },
  standards: {},
  contracts: [],
};

/** Decode one attributed YAML section without relying on line wrapping. */
function decodedSection(input: string, name: string) {
  const section = input.split(`## ${name}\n`)[1]?.split('\n\n## ')[0];
  assert.ok(section, `Missing section: ${name}`);
  const [source, ...body] = section.split('\n\n');
  return { source, value: parse(body.join('\n\n')) as unknown };
}

test('request preserves complete selected content with source and task placeholders', () => {
  const result = new Architecture().request(capture, { component: 'acting', activity: 'work' });
  const activitySection = decodedSection(result.request.input, 'Activity');
  assert.equal(
    activitySection.source,
    'Source: .arc/architecture/components/acting.yaml (activities.work)',
  );
  assert.deepEqual(activitySection.value, {
    component: 'acting',
    purpose: actingPurpose,
    activity: 'work',
    instructions,
  });
  assert.deepEqual(result.placeholders, [
    '<assignment>',
    '<goal>',
    '<milestone>',
    '<acceptance>',
    '<evidence>',
    '<worktree>',
  ]);
  assert.match(result.request.input, /Goal: <goal>/);
  assert.match(result.request.input, /assignment: <assignment>/);
  assert.ok(result.request.input.includes('Always write human-facing responses in Markdown'));
  assert.ok(result.request.input.includes('paragraphs, lists, tables'));
  assert.ok(result.request.input.includes('preserve the required machine-readable format'));
});

test('AGT-11 advertises exact mapped requests, escalation and delegation early', () => {
  const scenario = requestCapture();
  const selection = { component: 'acting', activity: 'work' };
  const architecture = new Architecture();
  const { request } = architecture.request(scenario, selection);
  assert.ok(
    request.input.indexOf('## Request, escalate, or delegate') <
      request.input.indexOf('## Activity'),
  );
  assert.match(
    request.input,
    /activity: compare[\s\S]*?tool: probe-upstream[\s\S]*?arguments:\n\s+activity: compare/,
  );
  assert.match(request.input, /escalation:\n\s+tool: decide/);
  assert.match(request.input, /delegation:\n\s+tool: contribution/);
  assert.doesNotMatch(request.input, /Incorrect foreign report/);
  assert.deepEqual(stewardSelection('acting', scenario), selection);
  const readOnly = architecture.request(scenario, selection, { readOnly: true }).request;
  assert.doesNotMatch(readOnly.input, /probe-upstream|tool: decide|tool: contribution/);
});

test('a custom requested activity gets the existing typed report and a sequence step cannot be requested', () => {
  const scenario = requestCapture();
  assert.equal(requestedActivity(scenario, 'acting', 'work'), undefined);
  assert.equal(
    requestedActivity(scenario, 'acting', 'compare')?.purpose,
    'Compare upstream behavior.',
  );
  const { options } = new Architecture().request(scenario, {
    component: 'acting',
    activity: 'compare',
  }).request;
  assert.deepEqual(options.outputSchema, researchReportSchema);
  assert.deepEqual(
    options.tools.map(({ name }) => name),
    ['read'],
  );
});

/** Give one requester distinct report and assisted action mappings without granting foreign access. */
function requestCapture(): Capture {
  return {
    ...capture,
    components: {
      ...capture.components,
      acting: {
        ...capture.components.acting!,
        activityFlow: { sequence: ['work'], requested: ['compare'] },
        activities: {
          work: { ...activity, operations: ['read', 'probe-upstream', 'decide', 'contribution'] },
          compare: { ...activity, purpose: 'Compare upstream behavior.' },
        },
      },
      other: {
        ...capture.components.other!,
        activityFlow: { sequence: [], requested: ['foreign'] },
        activities: {
          ...capture.components.other!.activities,
          foreign: { ...activity, purpose: 'Incorrect foreign report' },
        },
      },
    },
    operations: {
      read: { id: 'read', category: 'read', tool: 'read' },
      'probe-upstream': { id: 'probe-upstream', category: 'read', tool: 'research' },
      decide: { id: 'decide', category: 'read', tool: 'escalate' },
      contribution: { id: 'contribution', category: 'read', tool: 'supplier' },
    },
  };
}

test('component index exposes authored summaries and sources without foreign definitions', () => {
  const result = new Architecture().request(capture, { component: 'acting', activity: 'work' });
  const index = decodedSection(result.request.input, 'Component index');
  assert.equal(index.source, 'Source: .arc/architecture/components/');
  assert.deepEqual(index.value, {
    other: {
      source: '.arc/architecture/components/other.yaml',
      summary: 'A deliberately authored summary.',
    },
    plain: { source: '.arc/architecture/components/plain.yaml' },
  });
  const decoded = JSON.stringify(index.value);
  assert.ok(!decoded.includes(foreignPurpose));
  assert.ok(!decoded.includes(foreignInstruction));
  assert.ok(!decoded.includes('Another private purpose.'));
});

test('the inspection and rendered activity carry the same declared conversation', () => {
  const source = requestCapture();
  const work = source.components.acting!.activities.work!;
  Object.assign(work, { conversation: 'engineering' });
  const view = new Architecture().request(source, { component: 'acting', activity: 'work' });
  assert.equal(view.conversation, 'engineering');
  assert.match(view.request.input, /conversation: engineering/);
});

test('terminal Reflection can share a name without inheriting the caller operations', () => {
  const source = requestCapture();
  const component = source.components.acting!;
  const work = component.activities.work!;
  Object.assign(work, { conversation: 'engineering' });
  Object.assign(component.activityFlow!, { reflection: 'reflect' });
  Object.assign(component.activities, { reflect: { ...work } });
  const profiles = {
    ...source.profiles,
    standard: { ...source.profiles.standard!, webSearch: 'live' as const },
  };
  const select = (activity: string, readOnly: boolean) =>
    new Architecture().request(
      { ...source, profiles },
      { component: 'acting', activity },
      { readOnly },
    ).request.options;
  const current = select('work', false);
  const terminal = select('reflect', true);
  assert.equal(current.webSearchMode, 'disabled');
  assert.equal(terminal.webSearchMode, 'disabled');
  assert.ok(current.tools.some((tool) => tool.name === 'contribution'));
  assert.deepEqual(
    terminal.tools.map((tool) => tool.name),
    ['read'],
  );
});

test('continued requests retain only applicable sources and carry exact task changes', () => {
  const architecture = new Architecture();
  const selection = { component: 'acting', activity: 'work' };
  const request = (assignment: unknown) => architecture.request(capture, selection, { assignment });
  const prior = request({ retained: 'known', removed: 'expired', values: [1, 2, 3] });
  const next = request({ retained: 'known', added: null, values: [1, 4] });
  const delta = next.continuation!.after(prior.continuation!);
  assert.doesNotMatch(delta, /known|expired|Selected instructions/);
  assert.match(next.request.input, /known/);
  assert.ok(!JSON.stringify(next).includes('taskChanges'));
  const current = JSON.parse(delta.split('\n')[1]!);
  assert.equal(current.activity, 'work');
  assert.deepEqual(current.currentCapabilities, ['read']);
  assert.deepEqual(current.newOrChangedCapabilities, {});
  assert.deepEqual(current.taskChanges, [
    { path: ['assignment', 'removed'], remove: true },
    { path: ['assignment', 'added'], value: null },
    { path: ['assignment', 'values', '2'], remove: true },
    { path: ['assignment', 'values', '1'], value: 4 },
  ]);
});

test('continued evidence preserves every changed location for each exact path', () => {
  const request = (file: string) =>
    new Architecture().request(
      capture,
      { component: 'acting', activity: 'work' },
      {
        assignment: { evidence: [file] },
        evidence: [file, '/retained'],
      },
    ).continuation!;
  const input = request('/run/new').after(request('/run/old'));
  assert.doesNotMatch(input, /retained|\/run\/old/);
  assert.deepEqual(JSON.parse(input.split('\n')[1]!).evidenceChanges, [
    {
      directory: '/run/',
      files: [
        {
          name: 'new',
          paths: [
            ['assignment', 'evidence', '0'],
            ['evidence', '0'],
          ],
        },
      ],
    },
  ]);
});

test('fresh activity input preserves blank diff context between indented and long lines', () => {
  const diff = '--- a/file\n old text\n \n- old\n+ ' + instructions.trimEnd() + '\n';
  const selection = { component: 'acting', activity: 'work' };
  const { request } = new Architecture().request(capture, selection, { assignment: { diff } });
  const task = request.input.split('Goal: <goal>\n\n')[1]!.split('\n\n## ')[0]!;
  assert.equal(parse(task).assignment.diff, diff);
});

test('captured activity inventory distinguishes bindings without embedding all instructions', () => {
  const result = queryRepository(capture, { activities: true });
  assert.partialDeepStrictEqual(result, {
    revision: capture.source.revision,
    bindings: [{ activity: 'work', role: 'designer', profile: 'standard', components: ['acting'] }],
  });
  assert.doesNotMatch(JSON.stringify(result), /Foreign activity instructions/);
});

test('batched literal search preserves unique lines, scope and captured owners', () => {
  const source = {
    ...capture.source,
    paths: ['acting/one', 'other/two'],
    read: () => 'one two\nthree\none',
  };
  const query = { path: 'acting/', terms: ['one', 'two'] };
  assert.deepEqual(queryRepository({ ...capture, source }, query), {
    revision: source.revision,
    matches: [
      { path: 'acting/one', line: 1, text: 'one two', owners: ['acting'] },
      { path: 'acting/one', line: 3, text: 'one', owners: ['acting'] },
    ],
  });
  assert.throws(() => queryRepository(capture, { ...query, text: 'bad' }));
});

test('grouped searches preserve exact lines and contiguous passages across selected files', () => {
  const source = {
    ...capture.source,
    paths: ['acting/one', 'other/two', 'excluded'],
    read: (path: string) => {
      assert.notEqual(path, 'excluded');
      return 'context\n  match here\nend\n\nunrelated\n\nmatch again\n';
    },
  };
  const query = { paths: ['acting/', 'one', 'other/'], terms: ['match', 'here'] };
  const get = (excerpts: string) => queryRepository({ ...capture, source }, { ...query, excerpts });
  for (const [kind, excerpts] of Object.entries({
    lines: { 2: '  match here', 7: 'match again' },
    paragraphs: { 1: 'context\n  match here\nend', 7: 'match again' },
  })) {
    assert.deepEqual(get(kind), {
      revision: source.revision,
      files: [
        { path: 'acting/one', owners: ['acting'], excerpts },
        { path: 'other/two', owners: ['other'], excerpts },
      ],
    });
  }
  assert.throws(() => get('summary'));
});

test('independent searches share one capture without mixing path and term scopes', () => {
  const source = { ...capture.source, paths: ['acting/a', 'other/b'], read: () => 'red\nblue' };
  const searches = [
    { paths: ['acting/'], terms: ['red'], excerpts: 'lines' },
    { paths: ['other/'], terms: ['blue'], excerpts: 'paragraphs' },
    { paths: ['absent'], terms: ['red'], excerpts: 'lines' },
  ];
  const query = (input: object) => queryRepository({ ...capture, source }, input);
  assert.deepEqual(query({ searches }), {
    revision: source.revision,
    results: searches.map(query),
  });
  assert.throws(() => query({ searches: [...searches, { role: 'designer' }] }));
});

test('structural discovery exposes repeated guidance without returning whole guides', () => {
  const inventory = queryRepository(capture, { structure: true });
  assert.partialDeepStrictEqual(inventory, {
    revision: capture.source.revision,
    components: [
      {
        component: 'acting',
        purposeBytes: Buffer.byteLength(actingPurpose),
        instructions: { work: Buffer.byteLength(instructions) },
      },
    ],
    repetitions: [
      {
        locations: [
          { component: 'acting', activity: 'work', line: 1 },
          { component: 'plain', activity: 'review', line: 1 },
        ],
      },
    ],
  });
  assert(!JSON.stringify(inventory).includes(actingPurpose));
  assert.throws(() => queryRepository(capture, { structure: true, activities: true }));
});
