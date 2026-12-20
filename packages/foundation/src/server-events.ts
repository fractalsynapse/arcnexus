/** Read complete event frames from ArcNexus streams, including UTF-8 split across chunks. */
export async function readServerEvents(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  receive: (frame: string) => void | Promise<void>,
  signal?: AbortSignal,
) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  let pending = '';
  try {
    for (;;) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      signal?.throwIfAborted();
      if (chunk.done) return;
      pending += chunk.value;
      let boundary = pending.indexOf('\n\n');
      while (boundary !== -1) {
        await receive(pending.slice(0, boundary));
        pending = pending.slice(boundary + 2);
        boundary = pending.indexOf('\n\n');
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    await cancel();
    reader.releaseLock();
  }
}

/** Decode the named, single-line JSON frames emitted by the ArcNexus gateway. */
export function serverEvent(frame: string) {
  return {
    name: /^event: (.+)$/m.exec(frame)?.[1],
    data: /^data: (.+)$/m.exec(frame)?.[1],
    id: /^id: (.+)$/m.exec(frame)?.[1],
  };
}
