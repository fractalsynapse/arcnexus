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
  total: z.object({
    inputTokens: z.number().optional(),
    cachedInputTokens: z.number().optional(),
    cacheWriteInputTokens: z.number().optional(),
    outputTokens: z.number().optional(),
    reasoningOutputTokens: z.number().optional(),
  }),
});

export const turnResult = z.looseObject({
  id: z.string(),
  status: z.enum(['completed', 'failed', 'interrupted']),
  error: z.looseObject({ message: z.string(), codexErrorInfo: z.unknown().optional() }).nullish(),
});

export function modelCapacityFailure(turn: unknown) {
  const parsed = turnResult.safeParse(turn);
  return parsed.success &&
    parsed.data.status === 'failed' &&
    parsed.data.error?.codexErrorInfo === 'serverOverloaded'
    ? parsed.data.error.message
    : undefined;
}

const errorNotification = z.object({
  error: z.object({ message: z.string(), codexErrorInfo: z.unknown().optional() }),
  willRetry: z.boolean(),
});

/** Map one App Server activity to the shared Codex journal while retaining the original payload. */
export class AppServerEvents {
  private usage?: z.output<typeof usageSchema>['total'];
  private reported?: z.output<typeof usageSchema>['total'];

  /** Emit streaming text for the usual timeline and preserve unknown thread events verbatim. */
  event(native: AppServerNotification) {
    const { method, params } = native;
    if (method === 'item/agentMessage/delta') return { ...this.messageDelta(native), native };
    if (method === 'item/started' || method === 'item/completed')
      return { ...this.item(native), native };
    if (method === 'thread/tokenUsage/updated')
      this.usage = usageSchema.parse(params.tokenUsage).total;
    if (method === 'error') {
      const parsed = errorNotification.safeParse(params);
      if (parsed.success) {
        const { error, willRetry } = parsed.data;
        return {
          type: method,
          error: { code: error.codexErrorInfo, message: error.message, willRetry },
          native,
        };
      }
    }
    if (method === 'turn/completed')
      return { type: 'turn.completed', usage: this.report(), native };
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

  /** Attribute only the new part of the thread's cumulative provider report to this turn. */
  private report() {
    const current = this.usage;
    if (!current) return;
    const previous = this.reported;
    const delta = (field: keyof typeof current) => {
      const value = current[field];
      const reported = previous?.[field];
      return value === undefined || reported === undefined ? value : value - reported;
    };
    this.reported = { ...previous, ...current };
    this.usage = undefined;
    return {
      input_tokens: delta('inputTokens'),
      cached_input_tokens: delta('cachedInputTokens'),
      cache_write_input_tokens: delta('cacheWriteInputTokens'),
      output_tokens: delta('outputTokens'),
      reasoning_output_tokens: delta('reasoningOutputTokens'),
    };
  }
}
