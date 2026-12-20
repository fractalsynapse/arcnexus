import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync, readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { workerMcp, native, path } from '../fixtures/worker-mcp.js';
export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const source = 'const path = /(^|\\\\/)(?:dist|\\\\.git)(\\\\/|$)/;\nconst quote = "read me";\n';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

async function fixture(t: TestContext, text = source) {
  const f = await workerMcp(t, { commands: ['cat', 'sha256sum', 'arc-edit'] });
  writeFileSync(f.file, text);
  return f;
}

for (const [label, text] of [
  ['large UTF-8 source', 'Ω'.repeat(9_000_000)],
  ['literal quotes, backslashes and lines', source],
] as const)
  test('MCP preserves ' + label, native, async (t) => {
    const { call } = await fixture(t, text);
    const result = await call('cat ' + path);
    assert.equal(result.stdout.length, text.length);
    assert.equal(digest(result.stdout), digest(text));
    assert.equal((await call('sha256sum ' + path)).stdout, digest(text) + '  ' + path + '\n');
  });

test(
  'MCP checked edits preserve complete requests beyond the transport default body cap',
  native,
  async (t) => {
    const { call, file } = await fixture(t);
    const content = 'Complete source.\n'.repeat(400_000);
    await call('arc-edit', { path, expected: digest(source), content });
    assert.equal(digest(readFileSync(file, 'utf8')), digest(content));
  },
);

test('MCP empty-anchor refusal permits repair against the same hash', native, async (t) => {
  const { call, file, task } = await fixture(t);
  const expected = digest(source);
  await assert.rejects(
    call('arc-edit', { path, expected, transform: { replace: { before: '', after: '' } } }),
    /nonempty.*content.*omit.*transform/s,
  );
  assert.equal(readFileSync(file, 'utf8'), source);
  await call('arc-edit', { path, expected, content: 'repaired\n' });
  assert.equal(readFileSync(file, 'utf8'), 'repaired\n');
  assert(
    task
      .observations<{ editReceipt?: { before: string } }>()
      .some((e) => e.editReceipt?.before === expected),
  );
});

test('EX-1 EX-4 captured edit grants protect foreign paths and stale inputs', native, async (t) => {
  const { task, call, file } = await fixture(t);
  const expected = digest(source);
  for (const target of ['src/alpha/unique.ts', 'contracts/project.md', '.arc/contracts.yaml'])
    await assert.rejects(
      call('arc-edit', { path: target, expected: null, content: 'refused' }),
      /owner|protect|lock/i,
    );
  await assert.rejects(call('arc-edit', { path, expected: null, content: 'refused' }), /stale/i);
  assert.equal(readFileSync(file, 'utf8'), source);
  assert.throws(
    () => task.edits('beta', 'implementation', [{ path, expected, content: 'refused' }]),
    /unavailable/i,
  );
  assert.equal(readFileSync(file, 'utf8'), source);
});
