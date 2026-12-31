import { z } from 'zod';

const supervision = z.strictObject({
  owner: z.string().min(1),
  activity: z.string().min(1),
  mode: z.enum(['required', 'regression', 'project']),
});
export type Supervision = z.infer<typeof supervision>;
export const supervisedChecks = z.array(
  supervision.extend({ command: z.string().regex(/^[^\s-]\S*(?: \S+)*$/) }),
);

export function deployedSupervision() {
  return supervisedChecks.parse(JSON.parse(process.env.ARC_HOST_SUPERVISED_CHECKS ?? '[]'));
}
