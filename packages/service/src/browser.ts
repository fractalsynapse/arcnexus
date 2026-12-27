import { stackServiceName } from '../../foundation/src/runtime-image.js';
import { z } from 'zod';
const commands = z.array(z.string().regex(/^[a-zA-Z0-9_][\w.-]*(?: [-\w.:/@=+]+)*$/));
export const diagnostics = z.record(stackServiceName, commands);
export const rights = z.record(stackServiceName, commands.nullable());
export type ServiceGrants = z.infer<typeof rights>;
