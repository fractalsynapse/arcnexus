import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'yaml';
import { Architecture } from '../../src/index.js';

export const suite = { owner: 'architecture', level: 'integration', tags: ['regression'] } as const;

interface Contribution {
  name: string;
  owners?: string[];
}

interface Index {
  acceptsAssignments: string[];
  otherComponents?: string[];
  contributionOwnerDefault?: string;
  contributions: Contribution[];
}

/** Read the rendered index from the current captured repository catalog. */
function capturedIndex(): Index {
  const architecture = new Architecture();
  const capture = architecture.capture(process.cwd());
  const { input } = architecture.request(capture, {
    component: 'execution',
    activity: 'research',
  }).request;
  const section = input.split('## Component index\n')[1]?.split('\n\n## ')[0];
  assert.ok(section);
  const body = section.split('\n\n').slice(1).join('\n\n');
  return parse(body) as Index;
}

test('captured component index omits default contribution owners and has unique names', () => {
  const index = capturedIndex();
  assert.equal(index.contributionOwnerDefault, 'acceptsAssignments');
  assert.equal('otherComponents' in index, false);
  assert.equal('summaries' in index, false);
  const names = index.contributions.map(({ name }) => name);
  assert.equal(new Set(names).size, names.length);
  const byName = new Map(index.contributions.map((entry) => [entry.name, entry]));
  for (const name of ['documentation', 'refactoring', 'correction'])
    assert.equal(byName.get(name)?.owners, undefined);
  for (const name of [
    'amendment',
    'migration',
    'infrastructure',
    'journal-integrated',
    'supplier-integrated',
  ])
    assert.ok(byName.get(name)?.owners?.length, name);
});

test('every captured supervised verification binds the provisioned tests service', () => {
  const capture = new Architecture().capture(process.cwd());
  for (const [component, entry] of Object.entries(capture.components)) {
    for (const activity of Object.keys(entry.activities)) {
      const shell = capture.inspectVerification(component, activity).grants.shell;
      for (const command of shell.supervisedChecks ?? []) {
        assert.equal(
          shell.checkServices?.[command],
          'tests',
          `${component}/${activity}: ${command}`,
        );
      }
    }
  }
});

test('project test acceptance runs in the development tests service', () => {
  const capture = new Architecture().capture(process.cwd());
  for (const stage of ['acceptance', 'staging'] as const)
    assert.ok(
      capture.project.checks[stage]?.some(
        (entry) =>
          typeof entry !== 'string' &&
          entry.command === 'npm test' &&
          'service' in entry &&
          entry.service === 'tests',
      ),
      stage,
    );
});
