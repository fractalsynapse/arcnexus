import { z } from 'zod';

export const appServerNotification = z.object({
  method: z.string(),
  params: z.looseObject({ threadId: z.string(), turnId: z.string().optional() }),
});

export type AppServerNotification = z.output<typeof appServerNotification>;

const itemSchema = z.looseObject({
  type: z.string(),
  id: z.string(),
  text: z.string().optional(),
  phase: z.string().nullish(),
});

const usageSchema = z.object({
  last: z
    .object({ inputTokens: z.number(), cachedInputTokens: z.number() })
    .nullish()
    .catch(undefined),
  total: z.object({
    inputTokens: z.number().optional(),
    cachedInputTokens: z.number().optional(),
    cacheWriteInputTokens: z.number().optional(),
    outputTokens: z.number().optional(),
    reasoningOutputTokens: z.number().optional(),
  }),
});

export type NativeTotals = z.output<typeof usageSchema>['total'];

export const turnResult = z.looseObject({
  id: z.string(),
  status: z.enum(['completed', 'failed', 'interrupted']),
  error: z.looseObject({ message: z.string() }).nullish(),
});

/** Map one App Server activity to the shared Codex journal while retaining the original payload. */
export class AppServerEvents {
  private first?: z.output<typeof usageSchema>['last'];
  private previous: NativeTotals | undefined = {};

  /** A resumed thread with no observed baseline must report unknown for its first turn. */
  resume(previous: NativeTotals | undefined) {
    this.previous = previous;
  }
  private usage?: z.output<typeof usageSchema>['total'];

  /** Emit streaming text for the usual timeline and preserve unknown thread events verbatim. */
  event(native: AppServerNotification) {
    const { method, params } = native;
    if (method === 'item/agentMessage/delta') return { ...this.messageDelta(native), native };
    if (method === 'item/started' || method === 'item/completed')
      return { ...this.item(native), native };
    if (method === 'thread/tokenUsage/updated') {
      const { last, total } = usageSchema.parse(params.tokenUsage);
      if (
        !this.usage &&
        last &&
        this.previous &&
        total.inputTokens === (this.previous.inputTokens ?? 0) + last.inputTokens &&
        total.cachedInputTokens === (this.previous.cachedInputTokens ?? 0) + last.cachedInputTokens
      )
        this.first = last;
      this.usage = total;
      return { type: method, threadId: params.threadId, total, usage: this.report(), native };
    }
    if (method === 'turn/completed') {
      const firstInference = this.first;
      this.first = undefined;
      const usage = this.report();
      this.previous = this.usage;
      this.usage = undefined;
      return { type: 'turn.completed', usage, firstInference, native };
    }
    return { type: method, native };
  }

  /** Preserve actual deltas and let the shared timeline accumulate each item's text. */
  private messageDelta({ method, params }: AppServerNotification) {
    const { itemId, delta } = z.object({ itemId: z.string(), delta: z.string() }).parse(params);
    return { type: 'item.updated', item: { type: 'agent_message', id: itemId, delta }, method };
  }

  /** Normalize item names consumed by shared timeline and tool-frequency displays. */
  private item({ method, params }: AppServerNotification) {
    const item = itemSchema.parse(params.item);
    const completed = method === 'item/completed';
    const type =
      item.type === 'agentMessage'
        ? 'agent_message'
        : item.type === 'mcpToolCall'
          ? 'mcp_tool_call'
          : item.type;
    return { type: completed ? 'item.completed' : 'item.started', item: { ...item, type } };
  }

  /** Charge only this turn's increment of the provider's thread totals. */
  private report() {
    const previous = this.previous,
      current = this.usage;
    if (!current || !previous) return;
    const delta = (key: keyof typeof current) => {
      const total = current[key],
        prior = previous[key] ?? (Object.keys(previous).length ? undefined : 0);
      return total !== undefined && prior !== undefined && total >= prior
        ? total - prior
        : undefined;
    };
    return {
      input_tokens: delta('inputTokens'),
      cached_input_tokens: delta('cachedInputTokens'),
      cache_write_input_tokens: delta('cacheWriteInputTokens'),
      output_tokens: delta('outputTokens'),
      reasoning_output_tokens: delta('reasoningOutputTokens'),
    };
  }
}
