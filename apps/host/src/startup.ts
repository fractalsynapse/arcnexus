import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { Architecture } from '../../../packages/architecture/src/index.js';
import { canonicalProjectRemote } from '../../../packages/collaboration/src/index.js';
import { managedExecutor } from '../../../packages/execution/src/app-server.js';
import { verifyCheckSandbox } from '../../../packages/execution/src/index.js';
import { runtimeImageSchema } from '../../../packages/foundation/src/runtime-image.js';
import { readSecret } from '../../../packages/platform/src/index.js';
import { prepareCodexBinding } from './codex-binding.js';
import { openManagedCodex } from './managed-codex.js';
import { hostedStagingPublisher } from './staging-publisher.js';

const path = z.string().refine(isAbsolute);
const assignmentSchema = z.strictObject({
  remote: z.string().refine((value) => canonicalProjectRemote(value) === value),
  directory: path,
  storage: path,
  runtime: runtimeImageSchema,
  githubAppId: z.string().min(1).optional(),
  request: z.uuid(),
  parallel: z.boolean().optional(),
  revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
});

function assignedProject() {
  const file = process.env.ARC_HOST_ASSIGNMENT_FILE;
  const secret = process.env.ARC_HOST_DATABASE_URL_FILE;
  const worker = process.env.ARC_HOST_WORKER;
  if (process.env.ARC_ISOLATED_REVIEW !== '1' || !file || !secret || !worker)
    throw new Error('Hosted execution requires a trusted isolated assignment');
  const assignment = assignmentSchema.parse(JSON.parse(readFileSync(file, 'utf8')) as unknown);
  const captured = new Architecture().capture(assignment.directory);
  const source = captured.source;
  if (source.remote !== assignment.remote || source.revision !== assignment.revision)
    throw new Error('Hosted checkout differs from its captured assignment');
  return {
    ...assignment,
    worker,
    capture: captured,
    target: captured.project.delivery?.baseBranch,
    publisher: hostedStagingPublisher(assignment.request, worker),
    connectionString: readSecret(secret),
  };
}

/** Perform the same non-inference startup for a receipt or a provider preflight. */
export async function openAssignedHost() {
  if (process.getuid?.() === 0)
    throw new Error('The execution Host must run as a dedicated non-root user');
  const project = assignedProject();
  const merge = await project.publisher?.verify(project.remote, project.target);
  const assignment = { ...project, merge };
  verifyCheckSandbox(assignment.storage);
  prepareCodexBinding(assignment.directory, assignment.capture.project.bindings);
  const binding = trustedManagedBinding();
  const managed = await openManagedCodex(binding, assignment.directory);
  return { assignment, binding, managed };
}

function trustedManagedBinding() {
  const encoded = process.env.ARC_HOST_MANAGED_CODEX;
  if (!encoded) throw new Error('Hosted execution requires a trusted managed Codex broker');
  return managedExecutor.parse(JSON.parse(encoded));
}

export type HostAssignment = Awaited<ReturnType<typeof openAssignedHost>>['assignment'];
