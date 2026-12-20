import type { ActivityAuthority } from './authority.js';
import type { Capture } from './catalog.js';
import { researchDirectory } from './research.js';

type Catalog = Capture | ActivityAuthority;
interface Guide {
  capture: Catalog;
  requester: string;
  actor: string;
  requestedActivity: (owner: string, name: string) => { purpose?: string } | undefined;
}
type MappedTool = { id: string; tool?: string };

/** Help the requester choose the advertised tools without expanding its captured authority. */
export function activityGuidance(guide: Guide, operations: readonly MappedTool[]) {
  const research = operations.find(({ tool }) => tool === 'research');
  const escalate = operations.find(({ tool }) => tool === 'escalate');
  const supplier = operations.find(({ tool }) => tool === 'supplier');
  return {
    localWork: 'Correct local defects in this assignment.',
    ...(research && {
      requestedActivities: availableReports(guide, research.id),
    }),
    ...(escalate && {
      escalation: {
        tool: escalate.id,
        instructions:
          'For missing decisions or invalidated strategy give reason (gap and evidence), question (decision) and criteria (affected acceptance IDs). Direction routes human decisions.',
      },
    }),
    ...(supplier && {
      delegation: {
        tool: supplier.id,
        instructions:
          'Use for a needed change to a public contract owned by another component. Identify its owner through Team. Give contract, observable change, criterion and evidence in reason. Reuse work by milestone and covering supplier criterion ID. The owner chooses implementation.',
      },
    }),
  };
}

/** Resolve eligible reports from the same authority used by inbox dispatch. */
function availableReports(guide: Guide, tool: string) {
  const targets = reportTargets(guide);
  if (!targets.length) return [];
  return {
    tool,
    arguments: {
      question: 'Focused question the report should answer',
      decision: 'Pending decision and what would change it',
    },
    instructions:
      'Add target arguments. Consult retained reports first. End this activation after requesting the report. Resume here with full findings, sources, evidence and uncertainty.',
    targets,
  };
}

function reportTargets(guide: Guide) {
  const { capture, requester, actor, requestedActivity } = guide;
  const components = actor === 'director' ? Object.keys(capture.components) : [requester];
  return components.flatMap((component) => {
    const ids = requestedIds(capture, component, requester);
    return ids.flatMap((id) => {
      const activity = requestedActivity(component, id);
      if (!activity) return [];
      const research = id === 'research';
      return [
        {
          component,
          activity: id,
          purpose: activity.purpose ?? 'Gather external evidence for a pending decision.',
          ...(research && { archive: researchDirectory(capture, component) }),
          arguments: {
            ...(component !== requester && { component }),
            ...(!research && { activity: id }),
          },
        },
      ];
    });
  });
}

function requestedIds(capture: Catalog, component: string, requester: string) {
  return (
    capture.components[component]?.activityFlow?.requested ??
    (component === requester ? ['research'] : [])
  );
}
