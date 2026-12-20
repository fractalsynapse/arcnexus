import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Capture } from '../../../architecture/src/index.js';
import { scopedCheck } from '../fixtures/owner-quality.js';
import { applyEdits } from '../../src/edits.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

/** Use a small capture with two owners and one locked contract. */
function capture(root: string) {
  return {
    source: { root },
    project: { contractRegistry: 'owned/registry.yaml' },
    components: { one: { id: 'one', owns: ['owned'] }, two: { id: 'two', owns: ['other'] } },
    contracts: [{ file: 'owned/contract.md', stage: 'locked' }],
  } as unknown as Capture;
}

/** Create disposable workspace inputs and host-private evidence beside them. */
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'arcnexus-confinement-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, 'workspace');
  mkdirSync(join(workspace, 'owned'), { recursive: true });
  const path = join(workspace, 'owned/file.txt');
  writeFileSync(path, 'before');
  return { root, workspace, path };
}

test('EX-1–EX-5: checked edits enforce ownership, byte identity, locks and aliases', (t) => {
  const { root, workspace, path } = fixture(t);
  const authority = capture(workspace);
  const expected = createHash('sha256').update('before').digest('hex');
  const edit = { path: 'owned/file.txt', expected, content: 'after' };
  assert.throws(
    () => applyEdits(workspace, authority, 'one', [{ ...edit, expected: null }]),
    /Stale/,
  );
  assert.throws(() => applyEdits(workspace, authority, 'two', [edit]), /captured owners: one/);
  for (const name of ['owned/contract.md', 'owned/registry.yaml']) {
    assert.throws(
      () => applyEdits(workspace, authority, 'one', [{ ...edit, path: name }]),
      /Locked/,
    );
  }
  symlinkSync(root, join(workspace, 'owned/alias'));
  assert.throws(
    () => applyEdits(workspace, authority, 'one', [{ ...edit, path: 'owned/alias/file' }]),
    /Unsafe/,
  );
  assert.equal(readFileSync(path, 'utf8'), 'before');
  const [observed] = applyEdits(workspace, authority, 'one', [edit]);
  assert.equal(observed?.before, expected);
  assert.equal(readFileSync(path, 'utf8'), 'after');
});

test('EX-5: checked edits refuse hard links and preserve both names', (t) => {
  const { workspace, path } = fixture(t);
  const authority = capture(workspace);
  const original = readFileSync(path);
  const expected = createHash('sha256').update(original).digest('hex');
  const linkedPath = join(workspace, 'owned/hard-link.txt');
  linkSync(path, linkedPath);

  const edit = { path: 'owned/hard-link.txt', expected, content: 'after' };
  assert.throws(
    () => applyEdits(workspace, authority, 'one', [edit]),
    /Unsafe checked edit alias: owned\/hard-link\.txt/,
  );
  assert.deepEqual(readFileSync(path), original);
  assert.deepEqual(readFileSync(linkedPath), original);
});

test('a mixed-scope checked request preserves earlier receipts and applies none of the batch', (t) => {
  const { workspace, path } = fixture(t);
  const authority = capture(workspace);
  const expected = createHash('sha256').update('before').digest('hex');
  const [prior] = applyEdits(workspace, authority, 'one', [
    { path: 'owned/file.txt', expected, content: 'authorized' },
  ]);
  assert(prior?.after);
  assert.throws(
    () =>
      applyEdits(workspace, authority, 'one', [
        { path: 'owned/file.txt', expected: prior.after, content: 'new authorized bytes' },
        { path: 'other/foreign.txt', expected: null, content: 'outside scope' },
      ]),
    /captured owners: two/,
  );
  assert.equal(readFileSync(path, 'utf8'), 'authorized');
  assert(!existsSync(join(workspace, 'other/foreign.txt')));
});

function ownerCheck(workspace: string, log: string, required = false) {
  const authority = capture(workspace);
  authority.components.one!.owns = ['owned', 'packages/one'];
  authority.components.two!.owns = ['other', 'packages/two'];
  writeFileSync(join(workspace, 'probe.cjs'), "console.log('owner check executed')");
  return scopedCheck(authority, workspace, log, {
    owner: 'one',
    template: 'node probe.cjs {owner}',
    applicability: required ? undefined : 'owner-test-suites',
  });
}

/** Register a synthetic suite for the owner whose inventory the fixture represents. */
function writeOwnerSuite(workspace: string, owner: 'one' | 'two', name: string) {
  const directory = join(workspace, 'packages', owner, 'tests', 'unit');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, name),
    `export const suite = { owner: '${owner}', level: 'unit', tags: ['fixture'] } as const;\n`,
  );
}

test('an optional owner check without a suite records inapplicability before execution', async (t) => {
  const { root, workspace } = fixture(t);
  writeOwnerSuite(workspace, 'two', 'other.test.ts');
  const result = await ownerCheck(workspace, join(root, 'check.log'));
  assert.equal(result.status, 'not-applicable');
  assert.equal(
    readFileSync(result.log, 'utf8'),
    'Not applicable: No test suites for one in the current worktree\n',
  );
});

test(
  'an added source suite and a required check both reach the confined command',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { root, workspace } = fixture(t);
    for (const required of [true, false]) {
      if (!required) writeOwnerSuite(workspace, 'one', 'new.test.ts');
      const result = await ownerCheck(workspace, join(root, `check-${required}.log`), required);
      assert.equal(result.status, 0);
      assert.match(readFileSync(result.log, 'utf8'), /owner check executed/);
    }
  },
);

test(
  'EX-10: native check writes stay in the disposable overlay',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { root, workspace, path } = fixture(t);
    const privatePath = join(root, 'outside');
    writeFileSync(privatePath, 'outside');
    writeFileSync(
      join(workspace, 'probe.cjs'),
      `const fs=require('fs'); if(fs.existsSync(${JSON.stringify(privatePath)})) process.exit(46); fs.writeFileSync('owned/file.txt','overlay');console.log('confined');`,
    );
    const result = await scopedCheck(capture(workspace), workspace, join(root, 'check.log'), {
      owner: 'one',
      template: 'node probe.cjs',
    });
    assert.equal(
      result.status,
      0,
      existsSync(result.log) ? readFileSync(result.log, 'utf8') : 'missing log',
    );
    assert.match(readFileSync(result.log, 'utf8'), /confined/);
    assert.equal(readFileSync(path, 'utf8'), 'before');
  },
);
