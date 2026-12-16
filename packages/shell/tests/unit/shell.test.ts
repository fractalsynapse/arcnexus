import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import { shellPlugin } from '../../src/index.js';

export const suite = { owner: 'shell', level: 'unit', tags: ['regression'] } as const;

const grants = {
  commands: ['git diff', 'printf', 'sort'],
  scripts: [],
  verification: ['git diff --check'],
  environment: 'test',
};

test('SH-1 discovery and execution share one immutable activity grant', async () => {
  const context = new Context();
  await context.use(shellPlugin);
  const calls: string[] = [];
  const commands = [...grants.commands];
  const shell = context.shell.bind({ ...grants, commands }, async (source) => calls.push(source));
  commands.push('hidden');
  assert.deepEqual(await shell({ action: 'index' }), { ...grants, parsers: ['bash'] });
  const exec = 'git diff --stat && for x in a b; do printf "%s" "$x"; done | sort > /tmp/output';
  await shell({ action: 'bash', exec });
  for (const command of [
    'hidden',
    'git status',
    'printf "$(hidden)"',
    'git diff; hidden',
    '$tool',
    'git diff &&',
  ]) {
    await assert.rejects(shell({ action: 'bash', exec: command }));
  }
  assert.deepEqual(calls, [exec]);
});

test('EX-16 strict discovery and parser calls refuse malformed input before dispatch', async () => {
  const context = new Context();
  await context.use(shellPlugin);
  const shell = context.shell.bind({ ...grants, commands: [] }, async () => assert.fail());
  for (const args of [
    { action: 'index', exec: '' },
    { action: 'bash' },
    { action: 'bash', exec: ' ' },
    { action: 'bash', exec: 'printf', extra: true },
    { action: 'sql', exec: 'SELECT 1' },
    { action: 'bash', exec: 'printf' },
  ]) {
    await assert.rejects(shell(args));
  }
});
