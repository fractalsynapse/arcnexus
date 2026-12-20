import type { CommandOption } from '../../../../packages/ui/src/index.js';
import type { CommandContribution } from './command-catalog.js';

const recommendations = {
  id: 'recommend-objectives',
  operation: 'plan',
  label: 'Recommend objectives',
  defaultChecked: true,
} as const satisfies CommandOption;

export const planLaunch = {
  operation: recommendations.operation,
  command: 'task_plan',
  options: [recommendations],
  request: (instruction, options) =>
    options?.[recommendations.id]
      ? { command: 'task_plan', mode: 'recommend-objectives', focus: instruction }
      : { command: 'task_plan', objective: instruction },
} satisfies CommandContribution;
