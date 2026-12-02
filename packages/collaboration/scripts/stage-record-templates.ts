import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { recordTemplatePaths } from '../src/record-template-paths.js';

for (const path of Object.values(recordTemplatePaths)) {
  const target = join('dist/packages/collaboration/templates', path);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(path, target);
}
