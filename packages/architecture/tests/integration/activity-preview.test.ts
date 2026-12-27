import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { stringify } from 'yaml';
import { Architecture } from '../../src/index.js';
import { root, prepare } from '../fixtures/activity.js';
import { OwnershipProject } from './ownership-project.js';

export const suite = { owner: 'architecture', level: 'integration', tags: ['regression'] } as const;
const architecture = new Architecture();
const script = root + 'scripts/inspect-project.ts';

function fixture(t: TestContext) {
  const project = new OwnershipProject(t);
  const revision = prepare(project, {
    commands: ['node'],
    scripts: { 'inspect-project': 'console.log("approved");' },
  });
  const authority = architecture.captureAuthority(project.root, revision);
  const patch = (path: string, content: string | null) => ({
    path,
    before: authority.source.files?.includes(path) ? authority.source.read(path) : null,
    content,
  });
  const preview = (...changes: ReturnType<typeof patch>[]) =>
    architecture.previewAuthority(authority, changes);
  return { authority, project, patch, preview };
}

test('ARC-13 script-only proposals show every affected grant without publishing the new body', (t) => {
  const { authority, project, patch, preview } = fixture(t);
  project.write(script, 'candidate');
  const change = patch(script, 'throw new Error("never run this proposal");');
  const report = preview(change);
  assert.deepEqual(Object.keys(report.affected), ['beta/maintenance']);
  assert.equal(report.baseline, authority.source.revision);
  assert.match(JSON.stringify(report.changes), /inspect-project/);
  assert.deepEqual(report.files, [change]);
  assert.equal(authority.inspect('beta', 'maintenance').scripts[0]?.source, change.before);
  assert.equal(project.git('diff', '--name-only').trim(), script);
  assert.throws(() => preview({ ...change, before: 'candidate' }), /baseline/i);
  assert.throws(() => preview(change, change), /duplicate/i);
  assert.throws(() => preview(patch(script, 'const wrong: string = 3;')), /string/);
  assert.throws(() => preview(patch(script, null)), /unprovisioned/i);
});

test('ARC-25 preview resolves new scripts and exact activity and stage checks together', (t) => {
  const { authority, patch, preview } = fixture(t);
  const policy = structuredClone(authority.project);
  const beta = structuredClone(authority.components.beta!);
  const activity = beta.activities.maintenance!;
  policy.capabilities.environments.host!.scripts.push('proof');
  activity.shell.commands!.push('proof');
  activity.instructions = 'Inspect proof before submitting.';
  activity.verification = ['proof {owner}'];
  policy.checks.acceptance = ['proof assembled'];
  const descriptor = patch(root + 'project.yaml', stringify(policy));
  const component = patch(root + 'components/beta.yaml', stringify(beta));
  const source = patch(root + 'scripts/proof.ts', 'console.log(process.argv[2]);');
  assert.throws(() => preview(descriptor, component), /unprovisioned/i);
  assert.throws(() => preview(source), /unprovisioned/i);
  const report = preview(source, component, descriptor);
  assert.deepEqual(Object.keys(report.affected), ['beta/maintenance']);
  assert.match(JSON.stringify(report.changes), /proof beta/);
  assert.match(JSON.stringify(report.stages), /proof assembled/);
  assert.deepEqual(authority.inspectChecks('acceptance').shell.verification, []);
});

test('ARC-28 the original owner and registry constrain all files in a preview', (t) => {
  const { authority, patch, preview } = fixture(t);
  const component = structuredClone(authority.components.zeta!);
  component.owns.push('src/beta');
  const claim = patch(root + 'components/zeta.yaml', stringify(component));
  for (const path of [
    'src/beta/guide.md',
    authority.project.contractRegistry,
    root + 'scripts/../outside.ts',
    root + 'scripts/nested/proof.ts',
    root + 'other.ts',
  ]) {
    assert.throws(() => preview(claim, patch(path, 'invalid')), /scope|unsafe|path|script/i);
  }
});

test('ARC-13 shared instructions reach all consumers and stage-only changes stay separate', (t) => {
  const { authority, patch, preview } = fixture(t);
  const guide = preview(patch('contracts/guide.md', 'Updated shared guide'));
  assert.deepEqual(Object.keys(guide.affected).sort(), [
    'alpha/testing',
    'beta/maintenance',
    'zeta/testing',
  ]);
  assert.deepEqual(guide.stages, {});
  const policy = structuredClone(authority.project);
  policy.checks.acceptance = ['inspect-project assembled'];
  const stage = preview(patch(root + 'project.yaml', stringify(policy)));
  assert.deepEqual(stage.affected, {});
  assert.deepEqual(Object.keys(stage.stages), ['acceptance']);
  assert.match(JSON.stringify(stage.stages), /inspect-project assembled/);
  assert.throws(() => preview(patch('contracts/project.md', 'Changed lock')), /locked contract/);
});

test('ARC-13 review locates surviving text per consumer without treating it as approval', (t) => {
  const { authority, project } = fixture(t);
  const path = root + 'roles/steward.yaml';
  const role = authority.roles.steward!;
  const repeated = authority.components.beta!.activities.maintenance!.instructions;
  project.yaml(path, { ...role, instructions: [repeated + ' Keep the receipt.'] });
  project.git('add', path);
  project.git('commit', '-qm', 'Shared obligation');
  const base = architecture.captureAuthority(project.root, project.git('rev-parse', 'HEAD').trim());
  const result = architecture.previewAuthority(base, [
    { path, before: base.source.read(path), content: stringify(role) },
  ]);
  const change = result.changes[result.affected['beta/maintenance'] as number] as {
    removedGuidance: { text: string; matchingLines: number[] }[];
  };
  assert.ok(
    change.removedGuidance?.some(
      (row) => row.text.includes('Keep the receipt.') && !row.matchingLines.length,
    ),
    'Missing displaced rule',
  );
  assert.ok(
    change.removedGuidance.some((row) => row.text.includes(repeated) && row.matchingLines.length),
  );
});

test('ARC-31 preview rejects broken delivery references before adoption and identifies affected owners', (t) => {
  const { authority, preview, patch } = fixture(t);
  const update = (owner: string, dependencies: object) =>
    patch(
      root + 'components/' + owner + '.yaml',
      stringify({ ...authority.components[owner], dependencies }),
    );
  const provider = update('alpha', { provides: ['balances'] });
  const consumer = update('beta', { requires: [{ capability: 'balances' }] });
  assert.throws(() => preview(consumer), /unavailable capability/);
  assert.throws(
    () => preview(provider, update('beta', { delivers: ['balances'] })),
    /Ambiguous capability/,
  );
  assert.throws(() => preview(update('beta', { validation: ['missing'] })), /unknown dependency/);
  assert.throws(
    () => preview(update('beta', { validation: ['alpha'] })),
    /Missing consumer verification/,
  );
  assert.throws(() => preview(update('beta', { services: ['missing'] })), /unavailable service/);
  const report = preview(provider, consumer);
  assert('beta/maintenance' in report.affected);
  assert.match(JSON.stringify(report.changes), /balances/);
  assert.equal(authority.components.beta?.dependencies, undefined);
});
