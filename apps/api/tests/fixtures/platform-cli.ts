import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Context } from 'cordis';
import { serveApi } from '../../src/index.js';

export async function platformCli(
  t: TestContext,
  context: Context,
  project: string,
  root: string,
  token: string,
) {
  const { url, server } = await serveApi(context.api);
  t.after(() => server.close());
  const file = join(root, 'operator-token');
  writeFileSync(file, token, { mode: 0o600 });
  const cli = fileURLToPath(new URL('../../../cli/src/index.js', import.meta.url));
  return async (...args: string[]) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, [cli, '--json', 'platform', ...args], {
          env: {
            ...process.env,
            ARC_API_URL: url,
            ARC_PROJECT_ID: project,
            ARC_OPERATOR_TOKEN_FILE: file,
          },
        })
      ).stdout,
    ) as unknown;
}
