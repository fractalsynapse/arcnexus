import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { hostedReady } from '../../../packages/foundation/src/runtime-image.js';
import { docker, dockerWithDiagnostics } from './docker-host-image.js';

/** Report readiness only after the assigned container finishes its startup probes. */
export async function waitForHost(id: string) {
  const since = await processStart(id);
  const child = spawn('/usr/bin/docker', ['logs', '--follow', '--since', since, id], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  try {
    for await (const line of lines) if (line === hostedReady) return;
    throw new Error('The assigned Host stopped before it became ready. See its Docker logs.');
  } finally {
    lines.close();
    child.kill();
  }
}

/** Check the stopped container's exact init log before dropping an unclaimed receipt slot. */
async function hostLaunchEvidence(id: string) {
  const since = await processStart(id);
  const { stdout, stderr } = await dockerWithDiagnostics('logs', '--since', since, id);
  return { ready: stdout.split('\n').includes(hostedReady), stdout, stderr };
}

async function processStart(id: string) {
  return (await docker('inspect', '--format', '{{.State.StartedAt}}', id)).trim();
}

/** Retain failed startup evidence and free capacity only for a definitively unclaimed worker. */
export async function retainManagedFailure(
  id: string | undefined,
  directory: string,
  failure: unknown,
): Promise<never> {
  const message = failure instanceof Error ? failure.message : String(failure);
  const evidence = join(directory, 'managed-launch-' + randomUUID() + '.json');
  const observation = id && (await observeStoppedHost(id));
  writeFileSync(evidence, JSON.stringify({ message, observation }) + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
  if (id && observation && 'ready' in observation && !observation.ready)
    await docker('container', 'rm', id).catch(() => {});
  throw new Error('Managed Host launch failed. Evidence: ' + evidence, { cause: failure });
}

async function observeStoppedHost(id: string) {
  try {
    await docker('stop', id);
    return await hostLaunchEvidence(id);
  } catch (error) {
    return { observationError: (error as Error).message };
  }
}
