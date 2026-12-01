import { z } from 'zod';

const actorSchema = z.object({
  component: z.string(),
  activity: z.string(),
  role: z.string().optional(),
});
export const modelResponse = z.object({
  key: z.string(),
  sequence: z.string(),
  timestamp: z.string().nullable(),
  message: z.string(),
  actor: actorSchema.optional(),
});
export type ModelResponse = z.output<typeof modelResponse>;
export const modelResponseReference = modelResponse.omit({ key: true, message: true });
export type ModelResponseReference = z.output<typeof modelResponseReference>;
type Actor = z.output<typeof actorSchema>;
type Frame = { sequence: string; timestamp: string | null; run?: number; observation: unknown };
type NativeResponse = {
  nativeStarted?: Partial<Actor> & { activation: string };
  nativeFinished?: { activation: string; failure?: unknown };
  nativeEvent?: {
    activation?: string;
    event?: { type?: string; item?: { id?: string; type?: string; text?: string; phase?: string } };
  };
};

/** Keep item updates in their first message row, even after the result is marked final. */
export function nativeMessageKey(
  frame: Pick<Frame, 'run' | 'sequence'>,
  activation?: string,
  item?: string,
) {
  return item ? JSON.stringify([frame.run, activation, item]) : frame.sequence;
}

/** Select the last completed agent message for each successful activation. */
export class ExecutionResponses {
  private readonly actors = new Map<string, Actor>();
  private readonly pending = new Map<string, ModelResponse>();

  /** Read the attributed actor from its retained invocation. */
  actor(activation: string) {
    return this.actors.get(activation);
  }

  /** Return a response only when the invocation has finished successfully. */
  accept(frame: Frame): ModelResponse | undefined {
    const record = frame.observation as NativeResponse | null;
    if (!record) return;
    const { nativeStarted, nativeFinished, nativeEvent } = record;
    if (nativeStarted?.component && nativeStarted.activity) {
      const { activation, component, activity, role } = nativeStarted;
      this.actors.set(activation, { component, activity, role });
    }
    if (nativeFinished) {
      const response = this.pending.get(nativeFinished.activation);
      this.pending.delete(nativeFinished.activation);
      return nativeFinished.failure === undefined ? response : undefined;
    }
    const activation = nativeEvent?.activation;
    const item = nativeEvent?.event?.item;
    if (
      activation &&
      nativeEvent.event?.type === 'item.completed' &&
      finalCodexMessage(item) &&
      item.text
    )
      this.pending.set(activation, {
        key: nativeMessageKey(frame, activation, item.id),
        sequence: frame.sequence,
        timestamp: frame.timestamp,
        message: item.text,
        actor: this.actor(activation),
      });
  }
}

/** Return recorded responses in message chronology, including across agent handoffs. */
export function collectExecutionResponses(frames: readonly Frame[]) {
  const collector = new ExecutionResponses();
  const responses = frames.flatMap((frame) => {
    const result = collector.accept(frame);
    return result ? [result] : [];
  });
  return responses.sort((a, b) => Number(BigInt(a.sequence) - BigInt(b.sequence)));
}

/** Recognize an App Server answer or the legacy completed Codex message without phase metadata. */
export function finalCodexMessage<T extends { type?: unknown; phase?: unknown; text?: unknown }>(
  item: T | undefined,
): item is T & { text: string } {
  return (
    item?.type === 'agent_message' &&
    (item.phase == null || item.phase === 'final_answer') &&
    typeof item.text === 'string'
  );
}
