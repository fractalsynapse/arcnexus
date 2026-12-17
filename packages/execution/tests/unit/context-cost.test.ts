import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

const script = fileURLToPath(new URL('../../scripts/context-cost.js', import.meta.url));
const run = (events: unknown[]) =>
  JSON.parse(
    execFileSync(process.execPath, [script], {
      input: events.map((e) => JSON.stringify(e)).join('\n'),
      encoding: 'utf8',
    }),
  );
test('Separate repeated tool payloads from measured inference usage and missing observations', () => {
  const item = {
    type: 'item.completed',
    item: { type: 'command_execution', aggregated_output: 'é' },
  };
  const end = {
    type: 'turn.completed',
    usage: { input_tokens: 12, cached_input_tokens: 3, output_tokens: 2 },
  };
  const report = run([item, item, end]);
  assert.deepEqual(
    report.calls.map((c: { bytes: number; repeated: boolean }) => [c.bytes, c.repeated]),
    [
      [2, false],
      [2, true],
    ],
  );
  assert.equal(report.inferences, null);
  assert.equal(report.uncached, 9);
  const update = {
    type: 'thread/tokenUsage/updated',
    native: {
      params: { tokenUsage: { last: { inputTokens: 12, cachedInputTokens: 3, outputTokens: 2 } } },
    },
  };
  assert.deepEqual(run([update, end]).inferences, [{ cached: 3, uncached: 9, output: 2 }]);
  assert.equal(run([update, update, end]).reconciled, false);
});
