import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// The candidate never receives the completion token. Drain both streams before sealing the log.
const token = process.env.ARC_COMPLETION;
delete process.env.ARC_COMPLETION;
if (!token) throw Error('Missing verification attempt');
const supervisor = fileURLToPath(new URL('./assembly.js', import.meta.url));
const child = spawn(
  '/bin/sh',
  ['-ec', 'exec node "$@" 2>&1', 'assembly', supervisor, ...process.argv.slice(2)],
  { stdio: ['inherit', 'pipe', 'inherit'] },
);
const exit = once(child, 'close');
const digest = createHash('sha256');
for await (const chunk of child.stdout) {
  digest.update(chunk);
  if (!process.stdout.write(chunk)) await once(process.stdout, 'drain');
}
const [status] = await exit;
if (typeof status !== 'number') throw Error('Verification process interrupted');
process.stdout.write('\n' + token + ' ' + status + ' ' + digest.digest('hex') + '\n');
process.exitCode = status;
