import { stackServiceName } from '../../foundation/src/runtime-image.js';
import { z } from 'zod';

import { requiredCheckAssignment } from '../../coordination/src/index.js';

const supervision = z.strictObject({
  owner: z.string().min(1),
  activity: z.string().min(1),
  mode: z.enum(['required', 'regression', 'project']),
  fixture: z.literal('postgresql').optional(),
});
export type Supervision = z.infer<typeof supervision>;
export const supervisedChecks = z.array(
  supervision.extend({ command: z.string().regex(/^[^\s-]\S*(?: \S+)*$/) }),
);

const snapshot = z.strictObject({
  directory: z.string().regex(/^stack-source-[a-zA-Z0-9]+$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});

export const stackRequest = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('verify'),
    attempt: z.uuid().optional(),
    supervision: supervision.optional(),
    assignment: requiredCheckAssignment.optional(),
    source: snapshot,
    command: z.string(),
    dependencies: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.strictObject({ action: z.literal('up'), source: snapshot }),
  z.strictObject({
    action: z.literal('observe'),
    kind: z.enum(['ps', 'health', 'endpoint', 'logs']),
    services: z.array(stackServiceName).nonempty(),
  }),
  z.strictObject({ action: z.literal('rebuild'), source: snapshot, service: stackServiceName }),
  z.strictObject({ action: z.literal('restart'), source: snapshot, service: stackServiceName }),
  z.strictObject({
    action: z.literal('exec'),
    source: snapshot,
    service: stackServiceName,
    executable: z
      .string()
      .min(1)
      .refine((value) => !value.startsWith('-')),
    args: z.array(z.string()),
    cwd: z.string(),
  }),
  z.strictObject({ action: z.enum(['status', 'logs', 'down']) }),
]);
// Only the trusted Host can reach this private socket. MCP inputs never carry routing keys.
export const stackEnvelope = z.union([
  stackRequest,
  z.strictObject({
    milestone: z.string().regex(/^[a-f0-9]{64}$/),
    operation: stackRequest,
  }),
]);
export type StackRequest = z.infer<typeof stackRequest>;

export const predecessorBinding = z.strictObject({
  service: stackServiceName,
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  lockSha256: z.string().regex(/^[a-f0-9]{64}$/),
  entry: z.string().startsWith('/'),
});

export const stackObservation = z.strictObject({
  status: z.int().nullable(),
  output: z.string(),
  diagnostic: z.string().optional(),
  predecessor: predecessorBinding.optional(),
  serviceCwd: z.string().startsWith('/').optional(),
  providerFailure: z.literal('test-stack').optional(),
  source: z.string().optional(),
  images: z.record(z.string(), z.string()).optional(),
});
export const stackProgress = z.union([
  z.string(),
  stackObservation.pick({ source: true, images: true, serviceCwd: true }).required(),
]);
export type StackProgress = (frame: z.infer<typeof stackProgress>) => void;
export type StackObservation = z.infer<typeof stackObservation>;
export const testStackSocketName = 'test-stack.sock';

/** Keep the provider's own framing out of TAP without changing the retained evidence. */
export function stackReport(output: string, status: number, nonce?: string) {
  const parts = output.split('\nArcNexus command exit ');
  if (parts.length !== 2) return;
  const [line] = parts[1]!.split('\n');
  const [id, code, ...extra] = line!.split(' ');
  if (
    extra.length ||
    code !== String(status) ||
    (!nonce && parts[1] !== line + '\n') ||
    !z.uuidv4().safeParse(id).success ||
    (nonce && id !== nonce)
  )
    return;
  return parts[0];
}

export function deployedSupervision() {
  return supervisedChecks.parse(JSON.parse(process.env.ARC_HOST_SUPERVISED_CHECKS ?? '[]'));
}
