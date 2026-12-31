import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { rejectLegacyExecutionConfiguration } from '../../src/legacy-config.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const roots = [
  'packages/execution/src',
  'packages/service/src',
  'packages/verification/src',
  'packages/workflow/src',
  'apps/host/src',
  'apps/launcher/src',
];
const allowed = new Set([
  'packages/execution/src/legacy-config.ts',
  'apps/launcher/src/host-assignment.ts',
]);
const forbidden = [
  /\btest-stack\b/i,
  /testStackSocket/,
  /\btestStack\b/,
  /StackObservation/,
  /predecessorBinding/,
  /probeTestStack/,
  /runnerAvailability/,
  /runner-availability/,
  /stackCommands/,
  /assemblyWorker/,
  /assembly-worker/,
  /private PostgreSQL socket/i,
];

function files(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return files(path);
    return entry.isFile() && path.endsWith('.ts') ? [path] : [];
  });
}

test('W3b production source has no removed isolation-provider references', () => {
  const violations: string[] = [];
  for (const root of roots)
    for (const file of files(root)) {
      const relative = file.replaceAll('\\', '/');
      if (allowed.has(relative)) continue;
      const content = readFileSync(file, 'utf8');
      for (const pattern of forbidden)
        if (pattern.test(content)) violations.push(`${relative}: ${pattern}`);
    }
  assert.deepEqual(violations, []);
});

test('W3b contracts and launcher guidance no longer name the removed provider', () => {
  const filesToCheck = [
    'packages/execution/contract.md',
    'packages/service/contract.md',
    'packages/execution/README.md',
    'apps/launcher/README.md',
    '.arc/architecture/plan-template.md',
  ];
  for (const file of filesToCheck) {
    const content = readFileSync(file, 'utf8');
    for (const pattern of [
      /\btest-stack\b/i,
      /assembly worker/i,
      /predecessor mount/i,
      /private PostgreSQL socket/i,
    ])
      assert.doesNotMatch(content, pattern, `${file}: ${pattern}`);
  }
});

test('removed execution configuration reports an explicit migration error', () => {
  for (const field of ['testStack', 'testStackSocket', 'postgresqlImage', 'assembly', 'fixture'])
    assert.throws(
      () => rejectLegacyExecutionConfiguration({ [field]: 'legacy' }, 'task'),
      new RegExp(`Legacy task\\.${field} is no longer supported;.*developmentCompose`),
    );
});
