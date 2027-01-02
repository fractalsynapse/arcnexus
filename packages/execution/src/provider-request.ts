import { request, type IncomingMessage } from 'node:http';
/** Bind transport identity to the receipt-local Unix mount. No caller can pass a socket path. */
export function providerRequest(
  socketPath: string,
  input: unknown,
  signal: AbortSignal,
  progress?: (frame: unknown) => void,
) {
  const data = JSON.stringify(input);
  return new Promise<unknown>((resolve, reject) => {
    const call = request(
      {
        socketPath,
        path: '/',
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
      },
      (reply) => void providerResponse(reply, progress).then(resolve, reject),
    );
    call.once('error', reject);
    call.end(data);
  });
}

/** Retain the complete provider response and validate its observed result. */
async function providerResponse(reply: IncomingMessage, progress?: (frame: unknown) => void) {
  let body = '';
  reply.setEncoding('utf8');
  const streaming =
    reply.statusCode === 200 && reply.headers['content-type'] === 'application/x-ndjson';
  for await (const chunk of reply) {
    body += chunk;
    if (!streaming) continue;
    if (!progress) throw new Error('Unexpected provider stream');
    const lines = body.split('\n');
    body = lines.pop()!;
    for (const line of lines) progress(JSON.parse(line));
  }
  if (streaming && !body) throw new Error('Provider disconnected before confirming command exit');
  if (reply.statusCode !== 200) throw new Error(body || 'Worker provider rejected the operation');
  return JSON.parse(body) as unknown;
}
