import assert from 'node:assert/strict';
import test from 'node:test';
import { root, prepare, commit } from '../fixtures/activity.js';
import { Architecture } from '../../src/index.js';
import { OwnershipProject } from './ownership-project.js';

export const suite = { owner: 'architecture', level: 'integration', tags: ['regression'] } as const;

const architecture = new Architecture();

test('ARC-25 an explicit optional review command is independent from the mandatory Host verdict', (t) => {
  const repo = new OwnershipProject(t);
  const revision = prepare(repo, { commands: ['npm test'], paired: true });
  const beta = architecture.captureAuthority(repo.root, revision).components.beta!;
  const gate = {
    after: 'documentation',
    commands: ['npm test -- {owner}'],
    optionalDuring: ['documentation'],
  };
  const activities = {
    ...beta.activities,
    documentation: { ...beta.activities.documentation!, shell: { commands: ['npm test'] } },
  };
  repo.yaml(root + 'components/beta.yaml', {
    ...beta,
    activities,
    activityFlow: { ...beta.activityFlow, verification: gate },
  });
  const authority = architecture.captureAuthority(repo.root, commit(repo));
  assert.deepEqual(authority.inspect('beta', 'documentation').grants.shell.optionalChecks, [
    'npm test -- beta',
  ]);
  assert.deepEqual(authority.inspect('beta', 'documentation').grants.shell.verification, []);
  assert.deepEqual(
    authority.inspectVerification('beta', 'documentation').grants.shell.verification,
    ['npm test -- beta'],
  );
});
