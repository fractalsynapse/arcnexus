import { readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

if (process.env.ARC_BUILD_OUTPUT === resolve('dist')) {
  if (readdirSync('dist').length) throw Error('Build mount must start empty');
} else rmSync('dist', { recursive: true, force: true });
