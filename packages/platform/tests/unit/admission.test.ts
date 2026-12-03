import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from 'pg';
import { openPlatform } from '../../src/index.js';
import { boundary } from '../fixtures/admission.js';
import { capacityBoundary } from '../fixtures/capacity.js';

export const suite = { owner: 'platform', level: 'unit', tags: [] } as const;

test('installed public Platform exposes admission observation and revalidation', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'arc-admission-boundary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'bindings.json');
  writeFileSync(file, JSON.stringify({ operator: randomUUID(), projects: [] }));
  // Registration has no database I/O. Behavioral persistence is covered separately.
  const platform = await openPlatform({ database: new Client(), file, token: randomUUID() });
  boundary(platform);
  capacityBoundary(platform);
});
