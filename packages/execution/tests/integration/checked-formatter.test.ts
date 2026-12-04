import assert from 'node:assert/strict';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { CheckedFormatterFixture } from '../fixtures/checked-formatter.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

test(
  'checked formatting uses prepared candidate Prettier without a source installation',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const fixture = new CheckedFormatterFixture(t);
    await fixture.prepare();
    const receipt = await fixture.format();
    const formatted = 'const n = { count: 1 };\n';
    assert.equal(fixture.sourceText(), formatted);
    assert.deepEqual(receipt, {
      ...(receipt as { id: string }),
      path: 'fixture.txt',
      before: fixture.digest(),
      after: fixture.digest(formatted),
    });
    assert.deepEqual(await fixture.format(), receipt);
    const retained = fixture.task.observations<{ editReceipt?: unknown }>();
    assert.deepEqual(
      retained.filter((event) => event.editReceipt).map((event) => event.editReceipt),
      [receipt],
    );
    t.diagnostic(JSON.stringify({ receipt, formatted }));
  },
);

test('format transforms preserve owner, protected path, preimage and alias refusals', async (t) => {
  const fixture = new CheckedFormatterFixture(t);
  await assert.rejects(fixture.format('foreign.ts'), /captured owners/);
  await assert.rejects(fixture.format('registry.yaml'), /Locked contract or registry/);
  await assert.rejects(
    fixture.format('fixture.txt', fixture.digest('stale')),
    /Stale checked edit/,
  );
  const file = join(fixture.task.worktree!, 'fixture.txt');
  const target = join(fixture.task.worktree!, 'target.txt');
  writeFileSync(target, fixture.original);
  const { unlinkSync } = await import('node:fs');
  unlinkSync(file);
  symlinkSync(target, file);
  await assert.rejects(fixture.format(), /Unsafe checked edit alias/);
  assert.equal(readFileSync(target, 'utf8'), fixture.original);
  assert(
    !fixture.task.observations<{ editReceipt?: unknown }>().some((event) => event.editReceipt),
  );
});

test(
  'formatter errors preserve original bytes and retain the actual confined diagnostic',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const fixture = new CheckedFormatterFixture(t);
    await fixture.prepare();
    await assert.rejects(
      fixture.tools.invoke(
        { name: 'checked-edit', handler: 'edit' },
        {
          path: 'fixture.txt',
          expected: fixture.digest(),
          transform: { format: true, replace: { before: fixture.original, after: 'const = ;' } },
        },
      ),
      /Formatter exited .*evidence:/,
    );
    assert.equal(fixture.sourceText(), fixture.original);
    const log = fixture.task.evidence.findLast((path) => path.endsWith('-format.log'));
    assert(log);
    const diagnostic = readFileSync(log, 'utf8');
    t.diagnostic(JSON.stringify({ formatterLog: diagnostic }));
    assert.match(diagnostic, /SyntaxError/);
    assert(
      !fixture.task.observations<{ editReceipt?: unknown }>().some((event) => event.editReceipt),
    );
  },
);

test(
  'dependency preparation errors preserve source and retain the actual npm diagnostic',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const fixture = new CheckedFormatterFixture(t);
    writeFileSync(join(fixture.task.worktree!, 'package-lock.json'), '{invalid');
    await assert.rejects(fixture.format(), /Formatter dependency preparation exited 1; evidence:/);
    assert.equal(fixture.sourceText(), fixture.original);
    const preparations = fixture.task
      .observations<{
        dependencyPreparation?: { status: number; log: string; command: string };
      }>()
      .flatMap((event) => (event.dependencyPreparation ? [event.dependencyPreparation] : []));
    assert.equal(preparations.length, 1);
    const [failure] = preparations;
    assert.equal(failure!.status, 1);
    assert.equal(failure!.command, '/usr/bin/npm');
    assert(fixture.task.evidence.includes(failure!.log));
    const diagnostic = readFileSync(failure!.log, 'utf8');
    assert.match(diagnostic, /npm (?:error|ERR!) code EUSAGE/);
    assert.match(
      diagnostic,
      /(?:`npm ci` command|npm ci) can only install with an existing package-lock\.json/,
    );
    assert(
      !fixture.task.observations<{ editReceipt?: unknown }>().some((event) => event.editReceipt),
    );
    t.diagnostic(JSON.stringify({ preparation: failure, diagnostic }));
  },
);
