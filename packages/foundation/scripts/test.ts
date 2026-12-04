import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import { TestSelection, testInventory } from '../src/index.js';

const selection = new TestSelection(process.argv.slice(2));
const { owner } = selection;
const suites = testInventory(owner, selection);

console.log(`Running ${suites.length} test suite(s)${owner ? ` for ${owner}` : ''}`);
for (const { file, owner, level } of suites) console.log(`  ${owner} ${level} ${file}`);

const files = suites.map(({ file }) => file);
const environment = selection.environment();
if (selection.requireComplete) {
  if (selection.native !== undefined)
    process.env.ARCNEXUS_NATIVE_TESTS = environment.ARCNEXUS_NATIVE_TESTS;
  await requireComplete(files);
} else {
  const result = spawnSync(process.execPath, ['--test', ...files], {
    stdio: 'inherit',
    env: environment,
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

/** Keep a required verification gate red when a selected suite cannot exercise its cases. */
async function requireComplete(files: string[]) {
  const stream = run({ files });
  let completed = false;
  let incompleteSuite = false;
  stream.on('test:summary', ({ success, counts, file }) => {
    const passed =
      success && counts.passed > 0 && !counts.skipped && !counts.todo && !counts.cancelled;
    if (!passed && file) {
      incompleteSuite = true;
      console.error(`Required test suite did not complete all cases: ${file}`);
    }
    if (!file) completed = passed;
  });
  await pipeline(stream.compose(new spec()), process.stdout, { end: false });
  if (!completed || incompleteSuite) {
    console.error('Required tests must run and pass without skips, todos or cancellations.');
    process.exitCode = 1;
  }
}
