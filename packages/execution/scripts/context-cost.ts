/** Analyze one retained investigation without sending tool contents to the report. */
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { z } from 'zod';

const counter = z.number().int().nonnegative();
const completed = z.object({
  input_tokens: counter,
  cached_input_tokens: counter,
  output_tokens: counter,
});
const inference = z.object({
  inputTokens: counter,
  cachedInputTokens: counter,
  outputTokens: counter,
});
const calls: { tool: string; bytes: number | null; repeated: boolean | null }[] = [];
const seen = new Set<string>();
const steps: { cached: number; uncached: number; output: number }[] = [];
let totals: z.infer<typeof completed> | undefined;

function observe(tool: string, text: unknown) {
  if (typeof text !== 'string') {
    calls.push({ tool, bytes: null, repeated: null });
    return;
  }
  const digest = createHash('sha256').update(text).digest('hex');
  calls.push({ tool, bytes: Buffer.byteLength(text), repeated: seen.has(digest) });
  seen.add(digest);
}

for await (const line of createInterface({ input: process.stdin })) {
  const event = JSON.parse(line);
  if (event.type === 'thread/tokenUsage/updated') {
    const result = inference.safeParse(event.native?.params?.tokenUsage?.last);
    if (result.success) {
      const { inputTokens, cachedInputTokens, outputTokens } = result.data;
      steps.push({
        cached: cachedInputTokens,
        uncached: inputTokens - cachedInputTokens,
        output: outputTokens,
      });
    }
  }
  if (event.type === 'item.completed') {
    const item = event.item;
    if (item.type === 'command_execution') observe('exec', item.aggregated_output);
    if (item.type === 'mcp_tool_call') observe(item.tool, item.result?.content?.[0]?.text);
  }
  if (event.type === 'turn.completed') {
    if (totals) throw new Error('Expected one investigation turn');
    totals = completed.parse(event.usage);
  }
}
if (!totals) throw new Error('Missing completed turn usage');
const uncached = totals.input_tokens - totals.cached_input_tokens;
const reconciled =
  steps.length === 0
    ? null
    : steps.reduce((s, x) => s + x.cached, 0) === totals.cached_input_tokens &&
      steps.reduce((s, x) => s + x.uncached, 0) === uncached &&
      steps.reduce((s, x) => s + x.output, 0) === totals.output_tokens;
console.log(
  JSON.stringify({ calls, totals, uncached, inferences: steps.length ? steps : null, reconciled }),
);
