import type { ActivitySelection } from './activity.js';
import type { Capture } from './catalog.js';
/** Inspect the declared entry point without interpreting an activity name as policy. */
export function architectBinding(
  project: Capture['project'],
  feedback?: string,
  selection?: string,
) {
  const binding = project.architect;
  if (selection !== undefined) {
    if (!binding?.selections || !Object.hasOwn(binding.selections, selection))
      throw new Error('Unknown Architect activity selection: ' + selection);
    return { component: binding.component, activity: binding.selections[selection]! };
  }
  if (!binding) return;
  const { component, activity, feedbackActivity } = binding;
  return { component, activity: feedback?.trim() ? (feedbackActivity ?? activity) : activity };
}

/** Keep the original invocation across corrections, supplier returns and approval delivery. */
export function architectInvocation(
  task: import('../../execution/src/index.js').HostTask,
  feedback?: string,
  selection?: string,
) {
  const prior = task
    .observations<{
      architectureExecution?: {
        architect?: ActivitySelection;
        mode?: 'focused' | 'general';
        selection?: string;
      };
    }>()
    .find((item) => item.architectureExecution)?.architectureExecution;
  const name = prior?.selection ?? selection;
  const project = task.capture.project;
  const architect = prior?.architect ?? architectBinding(project, feedback, name);
  const focused = name
    ? architect?.activity === project.architect?.feedbackActivity
    : feedback?.trim();
  const mode = prior?.mode ?? (focused ? 'focused' : 'general');
  return { architect, mode, ...(name && { selection: name }) };
}
