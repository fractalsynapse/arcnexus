import { stackServiceName } from '../../foundation/src/runtime-image.js';
import { z } from 'zod';

const snapshot = z.strictObject({
  directory: z.string().regex(/^stack-source-[a-zA-Z0-9]+$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});

export const stackRequest = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('verify'),
    source: snapshot,
    command: z.string(),
    dependencies: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.strictObject({ action: z.literal('up'), source: snapshot }),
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
export type StackRequest = z.infer<typeof stackRequest>;

export const stackObservation = z.strictObject({
  status: z.int().nullable(),
  output: z.string(),
  diagnostic: z.string().optional(),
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
