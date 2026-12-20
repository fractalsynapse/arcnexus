import { createElement as h } from 'react';
import { Disclosure, IconButton, useCommandAction } from '../../../../packages/ui/src/index.js';
import { readGoal } from '../../../../packages/planner/src/inventory.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';
import { useBrowserPlatform } from './browser-platform.js';
import { guideName, type GuideFile } from './guide.js';
import type { GoalLane } from './run-lanes-data.js';
import { RunHistoryRows } from './run-lane-list.js';
import { RunLaneRow } from './run-lane-row.js';
import { goalFilePath, runGoalLink } from './run-route.js';
import type { Project } from './session.js';

type GoalProps = {
  lane: GoalLane;
  project: Project;
  root: string;
  queue?: WebCommands['submitWorkflow'];
};

export function GoalLaneRow({ lane, project, root, queue }: GoalProps) {
  const { id, guide, runs } = lane;
  const latest = runs[0];
  const label = guide ? (guide.name ?? guideName(guide)) : id;
  const path = goalFilePath(root, id, project.revision);
  const active = runs.some((run) => run.active);
  const action = useGoalLaunch(id, path, guide && queue, active);
  return h(RunLaneRow, {
    project: project.id,
    run: latest,
    name: label,
    href: latest ? undefined : runGoalLink(project.id, id),
    fullLabel: [label, guide?.description ?? latest?.instruction].filter(Boolean).join('\n\n'),
    extra: guide?.priority === undefined ? undefined : 'Priority ' + guide.priority,
    action:
      active || !guide
        ? undefined
        : h(IconButton, {
            icon: 'send',
            label: 'Queue ' + label,
            disabled: action.disabled,
            onClick: () => void action.launch(),
          }),
    history: h(GoalHistory, { runs: runs.slice(1), project: project.id, error: action.error }),
  });
}

function useGoalLaunch(id: string, path: string, submit: GoalProps['queue'], active: boolean) {
  const { pending, error, perform } = useCommandAction();
  const { gateway } = useBrowserPlatform();
  const launch = () =>
    perform(async () => {
      if (!submit || active) return;
      const file = await gateway.read<GuideFile>(path);
      await submit({
        command: 'task_run',
        goal: readGoal(id, file.content).body,
        standingGoal: id,
      });
    }, 'Unable to queue this goal.');
  return { disabled: pending || !submit, error, launch };
}

function GoalHistory({
  runs,
  project,
  error,
}: {
  runs: GoalLane['runs'];
  project: string;
  error: string;
}) {
  if (!runs.length && !error) return null;
  return h(
    'div',
    { className: 'arc-goal-history' },
    error && h('p', { role: 'alert' }, error),
    !!runs.length &&
      h(
        Disclosure,
        { label: 'Past runs', variant: 'section', metadata: runs.length },
        h(RunHistoryRows, { runs, project, includeInstruction: false }),
      ),
  );
}
