import { serviceScope } from './contribution-context.js';
import { join } from 'node:path';
import { z } from 'zod';
import {
  requiredCheckAssignment,
  type RequiredCheckAssignment,
} from '../../coordination/src/index.js';
import { imageDigest } from '../../foundation/src/runtime-image.js';
import { textDigest } from '../../foundation/src/index.js';
import { providerRequest } from './provider-request.js';

export const postgresSocket = 'private-check.sock';
export const postgresRequest = z.strictObject({
  action: z.enum(['prepare', 'dispose']),
  assignment: requiredCheckAssignment,
  milestone: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

/** No Host or model argument selects a mount source. */
export function fixtureKey(input: RequiredCheckAssignment) {
  return textDigest(
    JSON.stringify([input.receipt, input.execution, input.id, input.fixture, input.attempt]),
  );
}

export function postgresIdentity(image: string) {
  return 'linux/postgresql/' + imageDigest.parse(image);
}

/** Resolve only a receipt-local socket, independently of the provider's response. */
export function postgresClient(control: string, image: string) {
  const channel = join(control, postgresSocket);
  return {
    provider: postgresIdentity(image),
    async prepare(assignment: RequiredCheckAssignment, signal: AbortSignal) {
      const fixture = z
        .string()
        .parse(
          await providerRequest(
            channel,
            { action: 'prepare', assignment, milestone: serviceScope() },
            signal,
          ),
        );
      return { fixture, socket: join(control, fixtureKey(assignment), 'pg', '.s.PGSQL.5432') };
    },
    async dispose(assignment: RequiredCheckAssignment) {
      z.null().parse(
        await providerRequest(
          channel,
          { action: 'dispose', assignment, milestone: serviceScope() },
          new AbortController().signal,
        ),
      );
    },
  };
}
