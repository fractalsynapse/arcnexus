import type { ActivitySelection } from './activity.js';
import type { Capture } from './catalog.js';
/** Inspect the declared entry point without interpreting an activity name as policy. */
export function architectBinding(project: Capture['project'], feedback?: string) {
  const binding = project.architect;
  if (!binding) return;
  const { component, activity, feedbackActivity } = binding;
  return { component, activity: feedback?.trim() ? (feedbackActivity ?? activity) : activity };
}

/** Keep the original invocation across corrections, supplier returns and approval delivery. */
export function architectInvocation(
  task: import('../../execution/src/index.js').HostTask,
  feedback?: string,
) {
  const prior = task
    .observations<{
      architectureExecution?: { architect?: ActivitySelection; mode?: 'focused' | 'general' };
    }>()
    .find((item) => item.architectureExecution)?.architectureExecution;
  const mode = prior?.mode ?? (feedback?.trim() ? 'focused' : 'general');
  const architect = prior?.architect ?? architectBinding(task.capture.project, feedback);
  return { architect, mode };
}
