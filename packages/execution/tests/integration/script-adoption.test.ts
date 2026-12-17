import assert from 'node:assert/strict';
import test from 'node:test';
import { parse, stringify } from 'yaml';
import { prepareArchitectureProposal } from '../../../architecture/src/index.js';
import { refreshArchitecture } from '../../src/architecture-edits.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('ARC-28 adopts a provisioned Architect script and its grant only after exact approval', async (t) => {
  const fixture = new AdoptionFixture(t);
  fixture.controlAvailability(t);
  const { task } = fixture;
  const before = task.capture;
  const scripts = () =>
    task.capture.inspect('architecture', 'updating', false).grants.shell.scripts;
  const { proposal, script } = comparisonProposal(before);
  await fixture.approve(proposal);
  assert.deepEqual(scripts(), []);
  assert.equal(await refreshArchitecture(task, proposal.id, new AbortController().signal), true);
  assert.deepEqual(scripts(), ['compare']);
  assert.equal(task.capture.source.read(script.path), script.content);
  assert.deepEqual(before.inspect('architecture', 'updating', false).grants.shell.scripts, []);
  assert.deepEqual(
    task.capture.inspect('service', 'implementation', false).grants.shell.scripts,
    [],
  );
});

function comparisonProposal(before: AdoptionFixture['task']['capture']) {
  const script = { path: '.arc/architecture/scripts/compare.ts', content: 'console.log(1);' };
  const propose = proposalFor(before);
  const grants = comparisonGrants(before.source);
  const batch = [script, ...grants];
  const proposal = propose(batch);
  assert.throws(() => propose(batch, 'architecture'), /Architect-owned/);
  assert.throws(() => propose(batch, 'service'), /outside the approved scope/);
  assert.throws(() => propose([script]), /unprovisioned/i);
  assert.throws(
    () => propose([{ ...script, path: script.path.replace('compare', 'nested/compare') }]),
    /script/i,
  );
  assert.throws(
    () => propose([{ ...script, content: 'const x: number = "oops";' }, ...grants]),
    /number/,
  );
  return { proposal, script };
}

function comparisonGrants(source: { read(path: string): string }) {
  const policy = '.arc/architecture/project.yaml';
  const actor = '.arc/architecture/components/architecture.yaml';
  const project = parse(source.read(policy));
  const component = parse(source.read(actor));
  const environment = project.capabilities.environments.host;
  environment.commands.push('node');
  environment.scripts.push('compare');
  component.activities.updating.shell.commands = ['node', 'compare'];
  return [
    { path: policy, content: stringify(project) },
    { path: actor, content: stringify(component) },
  ];
}

function proposalFor(before: AdoptionFixture['task']['capture']) {
  return (changes: { path: string; content: string }[], owner?: string) =>
    prepareArchitectureProposal(
      before,
      {
        purpose: 'Provide a comparison program',
        consequences: ['The Architect can compare observations'],
        implementation: [],
        changes,
      },
      undefined,
      owner
        ? {
            authority: before,
            contribution: {
              owner,
              assignment: 'guide',
              execution: 'test',
              authority: before.source.revision,
              activation: 'steward',
            },
          }
        : undefined,
    );
}
