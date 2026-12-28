#!/usr/bin/node
import { createConnection, Socket } from 'node:net';
import { createInterface } from 'node:readline';
import type { Writable } from 'node:stream';

// No project dependencies or Host imports are available in the disposable guest.
const wire = createConnection({ path: '/run/verification.sock', allowHalfOpen: true });
const argv = process.argv.slice(2);
wire.write(JSON.stringify(argv) + '\n');
const outputs: Writable[] = [process.stdout, process.stdout, process.stderr];
const extra: Socket[] = [];
process.exitCode = 1;
const lines = createInterface({ input: wire });
for await (const line of lines) {
  const packet = JSON.parse(line);
  if ('descriptors' in packet) {
    for (const kind of packet.descriptors) {
      const fd = outputs.length;
      const socket = new Socket({
        fd,
        readable: kind !== 'out',
        writable: kind !== 'in',
        allowHalfOpen: true,
      });
      outputs.push(socket);
      extra.push(socket);
      if (kind !== 'out') forward(socket, fd);
    }
    forward(process.stdin, 0);
  } else if ('status' in packet) {
    process.exitCode = packet.status ?? 1;
    break;
  } else {
    outputs[packet.fd]!.write(Buffer.from(packet.data, 'base64'));
  }
}
process.stdin.pause();
for (const socket of extra) socket.end().unref();
wire.end();

function forward(stream: NodeJS.ReadableStream, fd: number) {
  const send = (data?: Buffer) => {
    if (wire.writable) wire.write(JSON.stringify({ fd, data: data?.toString('base64') }) + '\n');
  };
  stream.on('data', send);
  stream.once('end', () => send());
}
