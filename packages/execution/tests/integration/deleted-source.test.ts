import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { git } from '../../src/git.js';
import { native, path, workerMcp } from '../fixtures/worker-mcp.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const source = '\nconst name = "π";\n\n';
const digest = createHash('sha256').update(source).digest('hex');

async function setup(t: TestContext) {
  const { task, call, file } = await workerMcp(t, {
    commands: ['arc-edit', 'cat'],
    files: { [path]: source },
  });
  const root = task.worktree!;
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'config', 'user.email', 'fixture@example.com');
  git(root, 'checkout', '-qb', '7-task');
  task.branch = '7-task';
  task.issue = '7';
  const remove = async () => {
    await call('arc-edit', { path, expected: digest, content: null });
    assert(!existsSync(file));
    return git(root, 'rev-parse', 'HEAD');
  };
  const history = (target = path) =>
    call('arc-edit', { path: target, expected: null, historical: true });
  return { task, call, file, root, remove, history };
}

test(
  'EX-10 acknowledged deletion exposes the parent preimage and restoration remains a separate checked edit',
  native,
  async (t) => {
    const { task, call, file, root, remove, history } = await setup(t);
    const deleted = await remove();
    const result = await history();
    assert.deepEqual(JSON.parse(result.stdout), {
      path,
      expected: null,
      historical: true,
      sha256: digest,
      text: source,
    });
    assert.deepEqual(await history(), result);
    assert(!existsSync(file));
    assert.equal(git(root, 'rev-parse', 'HEAD'), deleted);
    await assert.rejects(
      call('arc-edit', { path, expected: null, historical: true, content: 'unexpected' }),
    );
    await call('arc-edit', { path, expected: null, content: source });
    assert.equal(readFileSync(file, 'utf8'), source);
    assert.notEqual(git(root, 'rev-parse', 'HEAD'), deleted);
    await assert.rejects(history());
    assert(
      task
        .observations<Deletion>()
        .some(
          ({ checkpoint, editReceipt }) =>
            checkpoint?.head === deleted && editReceipt?.after === null,
        ),
    );
  },
);

interface Deletion {
  checkpoint?: { head: string };
  editReceipt?: { before: string; after: string | null };
}

for (const invalid of [
  'unknown',
  'unacknowledged',
  'wrong-digest',
  'no-checkpoint',
  'foreign',
  'control-path',
] as const)
  test('EX-14 missing source recovery refuses ' + invalid + ' evidence', native, async (t) => {
    const { task, file, remove, history } = await setup(t);
    if (invalid === 'unacknowledged') unlinkSync(file);
    else await remove();
    if (invalid === 'wrong-digest' || invalid === 'no-checkpoint') {
      const event = task.observations<Deletion>().findLast(({ editReceipt }) => editReceipt);
      assert(event);
      task.note({
        ...event,
        ...(invalid === 'no-checkpoint'
          ? { checkpoint: undefined }
          : { editReceipt: { ...event.editReceipt, before: '0'.repeat(64) } }),
      });
    }
    const targets = {
      unknown: 'src/beta/unknown.txt',
      foreign: 'src/alpha/unique.ts',
      'control-path': '.git/config',
    };
    await assert.rejects(
      history(invalid in targets ? targets[invalid as keyof typeof targets] : path),
      /refus|unavailable|checkpoint|differ|path|edit/i,
    );
  });
