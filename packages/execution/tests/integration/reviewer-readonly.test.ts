import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ActivationTools } from '../../src/activation-tools.js';
import { StewardFixture } from '../fixtures/steward.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('a read-only reviewer edit is refused and leaves the candidate tree unchanged', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'arc-reviewer-readonly-'));
  const { task } = new StewardFixture(t, root);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = new ActivationTools(
    task,
    { component: 'owner', activity: 'review' },
    {
      readOnly: true,
      goal: 'Assess the candidate',
      assignment: {},
      acceptance: [],
      worktree: root,
    },
    t.signal,
  );
  const edit = tools.commands().get('arc-edit');
  assert(edit);
  await assert.rejects(
    edit([JSON.stringify({ path: 'reviewer-write.txt', expected: null, content: 'disallowed' })]),
    /Read-only activation/,
  );
  assert.equal(existsSync(join(root, 'reviewer-write.txt')), false);
});
