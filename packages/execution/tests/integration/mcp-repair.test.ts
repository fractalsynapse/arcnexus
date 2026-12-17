import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { CommandObservation } from '../../src/index.js';
import { workerMcp, native, path } from '../fixtures/worker-mcp.js';
export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

const command = 'node src/beta/check.mts';
const commands = ['arc-edit', 'arc-supplier', 'node'];

test(
  'MCP check, checked correction, recheck and supplier handoff retain observations',
  native,
  async (t) => {
    const { task, activation, call, file } = await workerMcp(t, {
      commands,
      verification: [command],
    });
    writeRegression(file, task.worktree!);
    await assert.rejects(call(command), /exit 37/);
    const expected = createHash('sha256').update('broken').digest('hex');
    const receipt = await call('arc-edit', { path, expected, content: 'fixed' });
    assert.equal(JSON.parse(receipt.stdout).path, path);
    assert.equal((await call(command)).status, 0);
    const results = task
      .observations<{ command?: CommandObservation }>()
      .flatMap((e) => (e.command ? [e.command] : []));
    assert.deepEqual(
      results.map((r) => r.status),
      [37, 0],
    );
    assert.notEqual(results[0]!.log, results[1]!.log);
    assert.deepEqual(
      results.map((r) => readFileSync(r.log, 'utf8')),
      ['exit 37\n', 'exit 0\n'],
    );
    const supplier = { owner: 'alpha', milestone: 'supplier', reason: 'Distinct work' };
    await call('arc-supplier', supplier);
    assert.deepEqual(activation.finish({ kind: 'completed' }), { kind: 'supplier', ...supplier });
  },
);

function writeRegression(file: string, root: string) {
  writeFileSync(file, 'broken');
  writeFileSync(
    join(root, 'src/beta/check.mts'),
    `
 import {readFileSync} from 'node:fs';
 const status=readFileSync('${path}','utf8')==='fixed'?0:37;
 console.log('exit '+status);
 process.exit(status);
 `,
  );
}
