import type { Capture } from './catalog.js';
import { requestedActivity, researchDirectory } from './research.js';

type MappedTool = { id: string; tool?: string };

/** Help the requester choose the advertised tools without expanding its captured authority. */
export function activityGuidance(
  capture: Capture,
  component: string,
  actor: string,
  operations: readonly MappedTool[],
) {
  const research = operations.find(({ tool }) => tool === 'research');
  const escalate = operations.find(({ tool }) => tool === 'escalate');
  const supplier = operations.find(({ tool }) => tool === 'supplier');
  return {
    localWork: 'Keep ordinary same-owner corrections within the current assignment.',
    ...(research && {
      requestedActivities: availableReports(capture, component, actor, research.id),
    }),
    ...(escalate && {
      escalation: {
        tool: escalate.id,
        instructions:
          'Use when a necessary decision is missing or new evidence invalidates the accepted strategy. State the missing input or assumption and its evidence in reason, the decision in question, and any affected acceptance IDs in criteria. Direction routes decisions requiring human authority.',
      },
    }),
    ...(supplier && {
      delegation: {
        tool: supplier.id,
        instructions:
          'Use for a needed change to a public contract owned by another component. Identify the owner through Team. Provide the contract reference, required observable change, affected acceptance criterion and evidence in reason. To reuse existing work, provide its milestone and qualifying supplier criterion ID. The owner decides how to implement the change within its authority.',
      },
    }),
  };
}

/** Resolve eligible reports from the same authority used by inbox dispatch. */
function availableReports(capture: Capture, requester: string, actor: string, tool: string) {
  const components = actor === 'director' ? Object.keys(capture.components) : [requester];
  return components.flatMap((component) => {
    const historical = component === requester ? ['research'] : [];
    const ids = capture.components[component]?.activityFlow?.requested ?? historical;
    return ids.flatMap((id) => {
      const activity = requestedActivity(capture, component, id);
      if (!activity) return [];
      const research = id === 'research';
      return [
        {
          component,
          activity: id,
          purpose: activity.purpose ?? 'Gather external evidence for a pending decision.',
          ...(research && { archive: researchDirectory(capture, component) }),
          tool,
          arguments: {
            ...(component !== requester && { component }),
            ...(!research && { activity: id }),
            question: 'Focused question the report should answer',
            decision: 'Pending decision and what would change it',
          },
          instructions:
            (research ? 'Consult relevant retained reports first. ' : '') +
            'End this activation after requesting the report. The inbox returns complete findings, sources, evidence and uncertainty to this position.',
        },
      ];
    });
  });
}
