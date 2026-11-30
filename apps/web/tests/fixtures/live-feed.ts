/** Open a controlled SSE stream and allow its fixture to send later observations. */
export function liveFeed(opening: string) {
  let changes: ReadableStreamDefaultController<Uint8Array> | undefined;
  const send = (frame: string) => changes?.enqueue(new TextEncoder().encode(frame));
  return {
    send,
    close: () => changes?.close(),
    response: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            changes = controller;
            if (opening) send(opening);
          },
          cancel() {
            changes = undefined;
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
  };
}
