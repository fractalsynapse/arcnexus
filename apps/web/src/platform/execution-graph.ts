import { createElement as h } from 'react';
import type { RunMeasurements } from '../../../../packages/coordination/src/index.js';
import { Disclosure, Readouts, elapsedTime } from '../../../../packages/ui/src/index.js';

export type TaskGraph = NonNullable<ReturnType<RunMeasurements['snapshot']>['taskGraph']>;

/** Show recorded service readiness separately from current activity or final delivery. */
export function ExecutionGraph({ graph }: { graph: TaskGraph }) {
  return h(
    Disclosure,
    { label: 'Milestone graph · revision ' + graph.version, variant: 'section' },
    graph.nodes.map((node) => h(Milestone, { key: node.id, node })),
  );
}

function Milestone({ node }: { node: TaskGraph['nodes'][number] }) {
  const { id, owner, contribution, dependsOn, services, checkpoint, phase, deadline } = node;
  return h(
    'section',
    { className: 'arc-platform-stack', 'aria-label': id },
    h('strong', null, id + ' · ' + phase),
    h(Readouts, {
      values: [
        ['Owner', owner],
        ['Sequence', contribution ?? 'Default'],
        ['Scope', node.original ? 'Original' : 'Added'],
        ['Depends on', dependsOn?.join(', ') || 'None'],
        [
          'Deadline',
          deadline === undefined ? 'Not dispatched' : new Date(deadline).toLocaleString(),
        ],
        [
          'Service startup',
          services
            ? (services.ready ? 'Ready' : 'Failed') + ' · ' + elapsedTime(services.durationMs)
            : 'No observation',
        ],
        ...Object.entries(services?.images ?? {}).map(
          ([key, value]) => ['Image · ' + key, h('code', null, key + ' · ' + value)] as const,
        ),
        ...(checkpoint ? [['Checkpoint', h('code', null, checkpoint)] as const] : []),
      ],
    }),
  );
}
