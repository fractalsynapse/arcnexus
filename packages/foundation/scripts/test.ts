import { requireComplete } from './complete.js';
import { spawnSync } from 'node:child_process';
import { TestSelection, testInventory } from '../src/index.js';

const selection = new TestSelection(process.argv.slice(2));
const { owner } = selection;
const suites = testInventory(owner, selection);

console.log(`Running ${suites.length} test suite(s)${owner ? ` for ${owner}` : ''}`);
for (const { file, owner, level } of suites) console.log(`  ${owner} ${level} ${file}`);

const environment = selection.environment();
if (selection.requireComplete && selection.native !== undefined)
  process.env.ARCNEXUS_NATIVE_TESTS = environment.ARCNEXUS_NATIVE_TESTS;

// Compose network creation can interrupt Chromium module loads even on loopback.
const isolate = suites.some(({ tags }) => tags.includes('compose'));
const browser: string[] = [],
  other: string[] = [];
for (const { file, tags } of suites)
  (isolate && tags.includes('browser') ? browser : other).push(file);
for (const files of [browser, other]) {
  if (!files.length) continue;
  if (selection.requireComplete) await requireComplete(files);
  else {
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], {
      stdio: 'inherit',
      env: environment,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = result.status ?? 1;
  }
}
