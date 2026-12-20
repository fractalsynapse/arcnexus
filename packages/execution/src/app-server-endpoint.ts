import { join } from 'node:path';
import { z } from 'zod';

export const managedCodexWorker = {
  control: '/run/arcnexus/codex-control',
  tools: '/run/arcnexus/codex-tools',
  listener: 'app.sock',
  executorPort: 8765,
} as const;

export const managedExecutor = z.strictObject({
  environment: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});

/** Resolve an activity-specific tool endpoint inside this receipt's private mount. */
export function managedToolPath(directory: string, capability: string) {
  return join(directory, z.uuid().parse(capability.slice(1)) + '.sock');
}
