import assert from 'node:assert/strict';
import test from 'node:test';
import { stringify } from 'yaml';
import { definitionIssues } from '../../src/catalog-schema.js';
import { recordedActivityInstructions } from '../../src/browser.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const activity = {
  role: 'designer',
  profile: 'standard',
  instructions: 'Read the accepted guide.\n\n- Compare it with the actual contract.',
  environment: 'host',
  shell: {},
  data: { resources: [] },
  verification: [],
  standards: [],
};
const component = {
  id: 'sample',
  purpose: 'Verify independent activity sequences',
  owns: ['sample'],
  activityFlow: { sequence: ['inspect', 'change'], requested: ['investigate'] },
  activities: {
    inspect: activity,
    change: activity,
    investigate: {
      ...activity,
      purpose: 'Compare the upstream implementation and return evidence.',
    },
  },
};

/** Validate the same authored bytes that Architect File and the Host accept. */
function issues(changes: Partial<typeof component> = {}) {
  return definitionIssues('components', component.id, stringify({ ...component, ...changes }));
}

test('ARC-31 accepts custom activity IDs and one Markdown instructions document', () => {
  assert.deepEqual(issues(), []);
});

test('ARC-31 refuses repeated, unknown and overlapping flows or missing purpose', () => {
  const sequence = ['inspect', 'inspect', 'missing', 'investigate'];
  const error = issues({ activityFlow: { sequence, requested: ['investigate', 'change'] } });
  assert.match(error.join('\n'), /activityFlow\.sequence\.1.*already listed/);
  assert.match(error.join('\n'), /activityFlow\.sequence\.2.*Unknown activity/);
  assert.match(error.join('\n'), /activityFlow\.requested\.0.*already listed/);
  assert.match(error.join('\n'), /activities\.change\.purpose.*purpose/);
});

test('recorded instruction lists remain readable while new definitions require a Markdown string', () => {
  const { activities } = component;
  const legacy = ['Keep this paragraph.', '```text\nKeep this code.\n```'];
  const error = definitionIssues(
    'components',
    component.id,
    stringify({
      ...component,
      activities: { ...activities, inspect: { ...activity, instructions: legacy } },
    }),
  );
  assert.match(error.join('\n'), /activities\.inspect\.instructions.*expected string/);
  assert.equal(recordedActivityInstructions.parse(legacy), legacy.join('\n\n'));
  assert.equal(recordedActivityInstructions.parse(activity.instructions), activity.instructions);
});

test('the catalog rejects malformed conversation names and Host conversation bindings', () => {
  const invalid = (fields: object) =>
    issues({
      activities: { ...component.activities, inspect: { ...activity, ...fields } },
    });
  assert.deepEqual(invalid({ conversation: 'engineering' }), []);
  assert.match(invalid({ conversation: 'not a group' }).join(' '), /conversation/);
  assert.match(
    invalid({ conversation: 'group', executor: 'host', profile: undefined }).join(' '),
    /conversation/,
  );
});

test('ARC-31 named contributions may share assignment activities but never requested or Reflection grants', () => {
  const named = (sequence: string[]) =>
    issues({
      activityFlow: {
        ...component.activityFlow,
        ...{ sequences: { supplier: { purpose: 'Publish a fixture', sequence } } },
      },
    });
  assert.deepEqual(named(['change']), []);
  for (const values of [['inspect', 'inspect'], ['investigate'], ['missing'], []])
    assert.ok(named(values).length);
});

test('flat pricing must identify the selected model and its source', () => {
  const profile = {
    id: 'test',
    model: 'gpt-6.2-astra',
    reasoning: 'medium',
    webSearch: 'live',
  };
  const pricing = { model: profile.model, basis: 'fixture', input: 1, cachedInput: 0, output: 2 };
  const validate = (changes: object) =>
    definitionIssues(
      'execution-profiles',
      profile.id,
      stringify({ ...profile, pricing: { ...pricing, ...changes } }),
    );
  assert.deepEqual(validate({}), []);
  assert.match(validate({ model: 'other' }).join(), /pricing.model/);
  assert.match(validate({ basis: ' ' }).join(), /pricing.basis/);
  assert.match(validate({ input: -1 }).join(), /pricing.input/);
});

test('an amendment cannot discard a unique required check or substitute a different supervised binding', () => {
  const amendment = { purpose: 'Verify approved patch', contractOnly: true, sequence: ['change'] };
  const activityFlow = { ...component.activityFlow, sequences: { amendment } };
  const inspect = { ...activity, verification: [{ command: 'probe', supervised: true }] };
  const activities = {
    ...component.activities,
    inspect,
    change: { ...activity, verification: ['probe'] },
  };
  const validate = (source: object) =>
    definitionIssues(
      'components',
      'sample',
      stringify({ ...component, activityFlow, activities: source }),
    );
  assert.match(validate(activities).join('\n'), /retain.*verification/);
  assert.deepEqual(validate({ ...activities, change: inspect }), []);
});

test('ARC-31 distinguishes development inputs and rejects malformed dependency profiles', () => {
  const profile = {
    provides: ['invoice-reports'],
    delivers: ['yearly-statement'],
    services: ['store'],
    build: ['index'],
    validation: ['export'],
    exclusive: ['annual-close'],
    requires: [{ capability: 'payments', when: ['default'] }],
  };
  const inspect = (data: object) =>
    definitionIssues('components', component.id, stringify({ ...component, dependencies: data }));
  assert.deepEqual(inspect(profile), []);
  for (const change of [
    { provides: ['x', 'x'] },
    { requires: [{ capability: 'x', when: ['missing'] }] },
    { services: ['--project-name'] },
    { validation: 'export' },
    { unknown: ['x'] },
  ]) {
    assert.match(inspect({ ...profile, ...change }).join(' '), /dependencies/);
  }
});
