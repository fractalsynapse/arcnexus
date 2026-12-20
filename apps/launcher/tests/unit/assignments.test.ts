import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { serveAssignments } from '../../src/assignments.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

test('an idle assignment connection does not acquire the App Server account', async (t) => {
  const config = mkdtempSync(join(tmpdir(), 'arc-idle-launcher-'));
  t.after(() => rmSync(config, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: config };
  delete env.ARC_LAUNCHER_CODEX_EXECUTABLE;
  delete env.ARC_LAUNCHER_CODEX_HOME;
  t.mock.property(process, 'env', env);
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: ready\ndata: {}\n\n'));
      controller.close();
    },
  });

  await serveAssignments(body, randomUUID());
});
