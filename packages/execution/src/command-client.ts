import { connect } from 'node:net';
import { basename } from 'node:path';
import { text } from 'node:stream/consumers';

// This file runs only in the disposable namespace. The Host treats every byte as untrusted.
const name = basename(process.argv[1]!, '.ts');
const args = process.argv.slice(2);
if (args.at(-1) === '--stdin') args[args.length - 1] = await text(process.stdin);
const client = connect('/run/arc/commands');
client.end(JSON.stringify([name, ...args]));
const response = JSON.parse(await text(client));
process.stdout.write(response.stdout);
process.stderr.write(response.stderr);
process.exitCode = response.status;
