import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { managedToolPath } from '../../../packages/execution/src/app-server.js';

/** Bridge one opaque tool endpoint to the Host's private socket without network access to the Host. */
export async function relayManagedTools(directory: string, capability: string) {
  const socketPath = managedToolPath(directory, capability);
  const relay = createServer((incoming, outgoing) => {
    if (incoming.url !== capability || incoming.headers.origin || !incoming.method) {
      outgoing.writeHead(404).end();
      return;
    }
    forward(incoming, outgoing, socketPath, capability);
  });
  await new Promise<void>((resolve, reject) => {
    relay.once('error', reject);
    relay.listen(0, '127.0.0.1', () => {
      relay.off('error', reject);
      resolve();
    });
  });
  const address = relay.address();
  if (!address || typeof address === 'string') {
    relay.close();
    throw new Error('Managed tool relay did not obtain a loopback address');
  }
  return {
    url: `http://127.0.0.1:${address.port}${capability}`,
    close: () => {
      relay.close();
      relay.closeAllConnections();
    },
  };
}

/** Send only the matched MCP request to the socket allocated to this activity. */
function forward(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  socketPath: string,
  path: string,
) {
  const upstream = request(
    {
      socketPath,
      path,
      method: incoming.method,
      headers: { ...incoming.headers, host: '127.0.0.1' },
    },
    (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    },
  );
  upstream.on('error', () => {
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(502).end();
  });
  outgoing.once('close', () => upstream.destroy());
  incoming.on('error', () => upstream.destroy());
  incoming.pipe(upstream);
}
