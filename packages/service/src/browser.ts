import { stackServiceName } from '../../foundation/src/runtime-image.js';
import { z } from 'zod';
export const diagnostics = z.record(
  stackServiceName,
  z.array(z.string().regex(/^[a-zA-Z0-9_][\w.-]*(?: [-\w.:/@=+]+)*$/)),
);
export type ServiceGrants = z.infer<typeof diagnostics>;
