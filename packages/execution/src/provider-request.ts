import { request, type IncomingMessage } from 'node:http';
/** Bind transport identity to the receipt-local Unix mount. No caller can pass a socket path. */
export function providerRequest(socketPath: string, input: unknown, signal: AbortSignal) {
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
      (reply) => void providerResponse(reply).then(resolve, reject),
    );
    call.once('error', reject);
    call.end(data);
  });
}

/** Retain the complete provider response and validate its observed result. */
async function providerResponse(reply: IncomingMessage) {
  let body = '';
  reply.setEncoding('utf8');
  for await (const chunk of reply) body += chunk;
  if (reply.statusCode !== 200) throw new Error(body || 'Worker provider rejected the operation');
  return JSON.parse(body) as unknown;
}
