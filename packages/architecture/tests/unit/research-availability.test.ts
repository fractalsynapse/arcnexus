import assert from 'node:assert/strict';
import test from 'node:test';
import { requestActivity, requestAuthority } from '../fixtures/request-authority.js';
import { canResearch } from '../../src/index.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

function researchCapture(commands: string[], extra: Record<string, unknown> = {}) {
  const research = { ...requestActivity, purpose: 'Compare', shell: { commands }, ...extra };
  return requestAuthority({
    activityFlow: { sequence: [], requested: ['research'] },
    activities: { research },
  });
}
for (const grants of [
  [],
  ['cat', 'ls'],
  ['rg', 'git log'],
  ['echo', 'test', 'grep', 'tr', 'diff', 'stat'],
])
  test('read-only research admits ' + JSON.stringify(grants), () =>
    assert.ok(canResearch(researchCapture(grants), 'acting')),
  );

for (const command of ['missing', 'arc-edit', 'npm test', 'arc-escalate', 'node', 'xargs'])
  test('research rejects ' + command, () =>
    assert.throws(() => researchCapture([command]), /read.only|Unknown/),
  );

test('research requires a model profile and refuses Host executors', () => {
  assert.throws(
    () => researchCapture([], { executor: 'host', profile: undefined }),
    /read.only|Host/,
  );
  assert.throws(() => researchCapture([], { profile: undefined }), /profile/);
  assert.equal(canResearch(researchCapture([]), 'missing'), false);
});
