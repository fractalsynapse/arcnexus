import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Bind a real executable fixture outside source while keeping Git admission clean. */
export function installProvider(root: string) {
  const executable = join(root, '.git', 'refinement-provider.mjs');
  const provider = new URL('./refinement-provider.js', import.meta.url);
  writeFileSync(
    executable,
    '#!' + process.execPath + '\nimport ' + JSON.stringify(provider.href) + ';\n',
    {
      mode: 0o700,
    },
  );
  writeFileSync(
    join(root, '.git', 'bindings.yaml'),
    'schemaVersion: 1\ntools:\n  codex: ' + executable + '\n',
  );
  return executable;
}
