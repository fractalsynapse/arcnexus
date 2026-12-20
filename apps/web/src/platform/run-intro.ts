import { createElement as h } from 'react';
import { Disclosure, MarkdownView } from '../../../../packages/ui/src/index.js';
import { readGoal } from '../../../../packages/planner/src/inventory.js';
import { goalFilePath } from './run-route.js';
import { useResource } from './resource.js';
import type { GuideFile } from './guide.js';
import { useExecution } from './execution-scope.js';

/** Keep the starting instruction visible above each view of the same event log. */
export function RunIntro() {
  const { receipt, recorded, execution, goal: goalPreview, root, project } = useExecution();
  const request = receipt?.request.command === 'task_run' ? receipt.request : undefined;
  const goal = request?.standingGoal ?? recorded?.task?.goalId ?? goalPreview;
  const source = useResource<GuideFile>(
    goalPreview && root && project ? goalFilePath(root, goalPreview, project.revision) : undefined,
  );
  const content =
    request?.goal ?? recorded?.task?.instruction ?? goalPreviewBody(goalPreview, source.value);
  if (!content) return null;
  return h(
    Disclosure,
    {
      label: goal ? 'Goal' : 'Instruction',
      variant: 'section',
      defaultOpen: true,
      resetOn: execution ?? receipt?.id,
    },
    h(MarkdownView, { content, message: true }),
  );
}

function goalPreviewBody(id?: string, file?: GuideFile) {
  if (!id || !file) return;
  try {
    return readGoal(id, file.content).body;
  } catch {
    return file.content;
  }
}
