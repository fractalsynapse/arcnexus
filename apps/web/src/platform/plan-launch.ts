import type { CommandOption } from '../../../../packages/ui/src/index.js';
import type { WorkflowRequest } from '../../../../packages/commands/src/request.js';

const recommendations = {
  id: 'recommend-objectives',
  operation: 'plan',
  label: 'Recommend objectives',
  defaultChecked: true,
} as const satisfies CommandOption;

export const planLaunchOptions = [recommendations];

export function planLaunch(
  instruction?: string,
  options?: Readonly<Record<string, boolean>>,
): WorkflowRequest {
  return options?.[recommendations.id]
    ? { command: 'task_plan', mode: 'recommend-objectives', focus: instruction }
    : { command: 'task_plan', objective: instruction };
}
