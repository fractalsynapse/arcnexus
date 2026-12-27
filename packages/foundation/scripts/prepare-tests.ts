import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// A confined consumer receives the Host's immutable build for this exact snapshot.
if (process.env.ARC_BUILD_INPUT !== resolve('dist'))
  execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
