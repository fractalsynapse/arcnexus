import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withManagedWorkers } from './assignments.js';
import { docker, dockerWithDiagnostics, waitForContainer } from './docker-host-image.js';
import { hostAssignmentSchema } from './host-assignment.js';
import { startHost } from './host-runtime.js';

/** Exercise one isolated pinned assignment without listening for or claiming a receipt. */
export async function preflight(file: string) {
  const request = randomUUID();
  const config = hostAssignmentSchema.parse({
    ...JSON.parse(readFileSync(file, 'utf8')),
    request,
  });
  if (!config.stagingPublisher) throw new Error('Preflight requires a configured publisher');
  return withManagedWorkers(async (workers) => {
    const { id } = await startHost(config, 'preflight', workers, true);
    try {
      const clean = await waitForContainer(id, workers.signal);
      const { stdout, stderr } = await dockerWithDiagnostics('logs', id);
      const evidence = join(config.storage, request, 'preflight.log');
      writeFileSync(evidence, stdout + stderr, { mode: 0o600, flag: 'wx' });
      if (!clean) throw new Error('Hosted preflight failed. Evidence: ' + evidence);
      return { revision: config.revision, runtime: config.image.approvedImage, evidence };
    } finally {
      await docker('container', 'rm', '--force', id).finally(() => workers.exited(id));
    }
  });
}
