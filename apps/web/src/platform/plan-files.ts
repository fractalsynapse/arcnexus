import { createElement as h } from 'react';
import { DialogButton } from '../../../../packages/ui/src/index.js';
import type { FileFamily } from './guide.js';
import type { GuideKind } from '../../../../packages/planner/src/guide-data.js';

function planFamily(id: GuideKind, label: string, actions?: FileFamily['actions']): FileFamily {
  return {
    id,
    label,
    root: '.arc/' + id,
    actions,
    definition: {
      resource: id,
      format: 'markdown',
      guideMetadata: true,
      submission: (binding, draft) =>
        binding.submitWorkflow &&
        (() =>
          binding.submitWorkflow!({
            command: 'task_plan',
            draft: { ...draft, kind: id === 'objectives' ? id : undefined },
          })),
    },
  };
}

export const planFiles = [
  planFamily(
    'goals',
    'Goals',
    h(DialogButton, {
      icon: 'metrics',
      title: 'Progress',
      children: h('p', null, 'A verified measure is required to display goal progress.'),
    }),
  ),
  planFamily('objectives', 'Objectives'),
] as const;
