import { run } from 'node:test';
import { tap } from 'node:test/reporters';
import { pipeline } from 'node:stream/promises';

/** Keep a required verification gate red when a selected suite cannot exercise its cases. */
export async function requireComplete(files: string[]) {
  const stream = run({ files });
  let completed = false;
  let incompleteSuite = false;
  stream.on('test:summary', ({ success, counts, file }) => {
    const passed =
      success && counts.passed > 0 && !counts.skipped && !counts.todo && !counts.cancelled;
    if (!passed && file) {
      incompleteSuite = true;
      console.error(`# Required test suite did not complete all cases: ${file}`);
    }
    if (!file) completed = passed;
  });
  await pipeline(stream.compose(tap), process.stdout, { end: false });
  if (!completed || incompleteSuite) {
    console.error('# Required tests must run and pass without skips, todos or cancellations.');
    process.exitCode = 1;
  }
}
