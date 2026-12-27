import assert from 'node:assert/strict';
import test from 'node:test';
import { requestActivity, requestAuthority } from '../fixtures/request-authority.js';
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
const activity = { ...requestActivity, instructions };
const other = {
  purpose: foreignPurpose,
  summary: 'A deliberately authored summary.',
  activityFlow: { sequence: [], requested: ['foreign'] },
  activities: {
    direct: { ...activity, instructions: foreignInstruction },
    foreign: { ...activity, purpose: 'Incorrect foreign report' },
  },
};
const capture = requestCapture(false);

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
    /tool: arc-research request[\s\S]*?activity: compare[\s\S]*?arguments:\n\s+activity: compare/,
  );
  assert.match(request.input, /escalation:\n\s+tool: arc-escalate/);
  assert.match(request.input, /delegation:\n\s+tool: arc-supplier/);
  assert.doesNotMatch(request.input, /Incorrect foreign report/);
  assert.deepEqual(stewardSelection('acting', scenario), selection);
  assert.throws(() => architecture.request(scenario, selection, { readOnly: true }), /read.only/);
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
  assert.match(JSON.stringify(options.outputSchema), /local.*findings.*empty array/i);
  assert.deepEqual(
    options.tools.map(({ name }) => name),
    ['shell', 'data', 'service'],
  );
});

/** Give one requester distinct report and assisted action mappings without granting foreign access. */
function requestCapture(actions = true, reflection = false): Capture {
  const work = actions
    ? {
        ...activity,
        conversation: 'engineering',
        shell: { commands: ['cat', 'arc-research request', 'arc-escalate', 'arc-supplier'] },
      }
    : activity;
  const acting = {
    purpose: actingPurpose,
    activityFlow: {
      sequence: ['work'],
      requested: ['compare'],
      ...(reflection && { reflection: 'reflect' }),
    },
    activities: {
      work,
      compare: { ...activity, purpose: 'Compare upstream behavior.' },
      ...(reflection && { reflect: { ...activity, conversation: 'engineering' } }),
    },
  };
  return requestAuthority(acting, other, { live: reflection, plain: activity });
}

test('component index exposes authored summaries and sources without foreign definitions', () => {
  const result = new Architecture().request(capture, { component: 'acting', activity: 'work' });
  const index = decodedSection(result.request.input, 'Component index');
  assert.equal(index.source, 'Source: .arc/architecture/components/');
  assert.deepEqual(index.value, {
    source: '.arc/architecture/components/<id>.yaml',
    acceptsAssignments: [],
    otherComponents: ['other', 'plain'],
    summaries: { other: 'A deliberately authored summary.' },
  });
  const decoded = JSON.stringify(index.value);
  assert.ok(!decoded.includes(foreignPurpose));
  assert.ok(!decoded.includes(foreignInstruction));
  assert.ok(!decoded.includes('Another private purpose.'));
});

test('the inspection and rendered activity carry the same declared conversation', () => {
  const source = requestCapture();
  const view = new Architecture().request(source, { component: 'acting', activity: 'work' });
  assert.equal(view.conversation, 'engineering');
  assert.match(view.request.input, /conversation: engineering/);
});

test('terminal Reflection shares the conversation without inheriting workflow commands', () => {
  const source = requestCapture(true, true);
  const select = (activity: string, readOnly: boolean) =>
    new Architecture().request(source, { component: 'acting', activity }, { readOnly }).request;
  const current = select('work', false);
  const terminal = select('reflect', true);
  assert.equal(current.options.webSearchMode, 'disabled');
  assert.equal(terminal.options.webSearchMode, 'disabled');
  assert.match(current.input, /arc-supplier/);
  assert.doesNotMatch(terminal.input, /arc-supplier/);
  assert.deepEqual(terminal.options.tools, current.options.tools);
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
  assert.deepEqual(current.currentCapabilities, ['shell', 'data', 'service']);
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
    files: undefined,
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
    files: undefined,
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
  const source = {
    ...capture.source,
    files: undefined,
    paths: ['acting/a', 'other/b'],
    read: () => 'red\nblue',
  };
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

test('Director sees one shared report invocation with exact local and foreign mappings', () => {
  const source = requestAuthority(
    {
      activityFlow: { sequence: ['work'], requested: ['research'] },
      activities: { work: activity, research: { ...activity, purpose: 'Check upstream.' } },
    },
    {
      ...other,
      owns: ['other', '.arc', 'contracts.yaml', 'plan.md'],
      activities: {
        ...other.activities,
        direct: { ...activity, shell: { commands: ['arc-research request'] } },
      },
    },
    { extra: { 'plan.md': {} } },
  );
  const { input } = new Architecture().request(source, {
    component: 'other',
    activity: 'direct',
  }).request;
  const routing = decodedSection(input, 'Request, escalate, or delegate').value;
  const text = JSON.stringify(routing);
  assert.equal(text.split('End this activation after requesting').length, 2);
  assert.equal(text.split('arc-research request').length, 2);
  assert.match(text, /Check upstream\./);
  assert.match(text, /Incorrect foreign report/);
  assert.ok(text.includes('.arc/research/acting'));
  assert.doesNotMatch(text, /plain/);
});

test('nested assignment schemas round-trip without expanded YAML indentation', () => {
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    properties: { sample: { enum: ['x', 'y'] } },
  };
  const { input } = new Architecture().request(
    capture,
    { component: 'acting', activity: 'work' },
    { assignment: { schema } },
  ).request;
  assert.ok(input.includes(JSON.stringify(schema)));
  const body = input.split('\n\n## Activity')[0]!.split('\n\nassignment:')[1];
  assert.ok(body);
  assert.deepEqual(parse('assignment:' + body).assignment, { schema });
});

test('routing and assigned outcomes precede reference material', () => {
  const source = requestCapture();
  const { input } = new Architecture().request(source, {
    component: 'acting',
    activity: 'work',
  }).request;
  const sections = [
    'Actor and project',
    'Request, escalate, or delegate',
    'Task',
    'Activity',
    'Role',
    'Capabilities',
    'Standards',
    'Contract references',
    'Component index',
    'Human-facing messages',
    'Activity grants',
  ];
  let previous = -1;
  for (const name of sections) {
    const position = input.indexOf('## ' + name + '\n');
    assert(position > previous, name);
    previous = position;
  }
  const selected = input.split('## Activity\n')[1]!;
  assert(selected.indexOf('instructions:') < selected.indexOf('purpose:'));
});

test('the final section states the exact captured grants', () => {
  const source = requestCapture();
  const { input } = new Architecture().request(source, {
    component: 'acting',
    activity: 'work',
  }).request;
  const { value } = decodedSection(input, 'Activity grants');
  const { shell, bash, resources } = source.inspect('acting', 'work').grants;
  assert(input.endsWith(JSON.stringify(value)));
  assert.deepEqual(value, { shell: { ...shell, bash }, data: { resources }, service: {} });
});

test('command hints precede Task only when all captured commands and resources apply', () => {
  const source = requestAuthority(
    {
      activityFlow: { sequence: ['work'], requested: [] },
      activities: { work: activity },
    },
    {},
    {
      resources: ['history'],
      hints: [
        { commands: ['cat'], text: 'Inspect supplied files.' },
        { commands: ['cat', 'ls'], text: 'Find files.' },
        { commands: ['cat'], resources: ['history'], text: 'Inspect history.' },
      ],
    },
  );
  const view = new Architecture().request(source, { component: 'acting', activity: 'work' });
  const { input } = view.request;
  assert.match(input, /Inspect supplied files\.[\s\S]*?## Task/);
  assert.doesNotMatch(input, /Find files\.|Inspect history\./);
});

test('catalog rejects unavailable command hints even when no activity would display them', () => {
  const acting = {
    activityFlow: { sequence: ['work'], requested: [] },
    activities: { work: activity },
  };
  for (const [hint, reason] of [
    [{ commands: ['unavailable'], text: 'Unknown command' }, /Unknown hint command/],
    [
      { commands: ['cat'], resources: ['absent'], text: 'Unknown relation' },
      /Unknown hint relation/,
    ],
  ] as const) {
    assert.throws(() => requestAuthority(acting, {}, { hints: [hint] }), reason);
  }
});

test('investigation and instruction sources stay distinct across a continuation', () => {
  const request = (workspaceRevision: string) =>
    new Architecture().request(
      capture,
      { component: 'acting', activity: 'work' },
      { investigation: { workspaceRevision } },
    );
  const initial = request('first');
  const { input } = initial.request;
  assert.partialDeepStrictEqual(decodedSection(input, 'Actor and project').value, {
    instructionAuthority: { revision: capture.source.revision },
  });
  assert.ok(input.includes('\n\nassignment:'));
  assert.match(input, /workspaceRevision: first/);
  assert.match(
    request('next').continuation!.after(initial.continuation!),
    /workspaceRevision.*next/,
  );
});

test('requested reports pin each stage and its evidence to the captured task', () => {
  const stage = { id: 'restart', question: 'Does the cursor survive?', evidence: ['journal/9'] };
  const render = (lifecycle: (typeof stage)[]) =>
    new Architecture().request(
      requestCapture(),
      { component: 'acting', activity: 'compare' },
      { lifecycle },
    ).request;
  const request = render([stage]);
  assert.ok(request.input.includes(stage.question));
  assert.partialDeepStrictEqual(request.options.outputSchema, {
    properties: {
      lifecycle: {
        additionalProperties: false,
        required: ['restart'],
        properties: {
          restart: {
            required: ['conclusion', 'evidence', 'basis'],
            properties: { evidence: { enum: stage.evidence } },
          },
        },
      },
    },
  });
  assert.throws(() => render([stage, stage]), /duplicate research stage/);
  assert.throws(() => render([{ ...stage, evidence: [] }]), /Invalid/);
});
