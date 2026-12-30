import type { ActivityAuthority } from './authority.js';
import type { Capture } from './catalog.js';

type Catalog = Capture | ActivityAuthority;
interface Guide {
  capture: Catalog;
  requester: string;
  actor: string;
  role: string;
  requestedActivity: (owner: string, name: string) => { purpose?: string } | undefined;
}
type MappedTool = { id: string; tool?: string };

/** Help the requester choose the advertised tools without expanding its captured authority. */
export function activityGuidance(guide: Guide, operations: readonly MappedTool[]) {
  const research = operations.find(({ tool }) => tool === 'research');
  const escalate = operations.find(({ tool }) => tool === 'escalate');
  const supplier = operations.find(({ tool }) => tool === 'supplier');
  return {
    localWork: localWork(guide.actor, guide.role),
    ...(research && {
      requestedActivities: availableReports(guide, research.id),
    }),
    ...(escalate && {
      escalation: {
        tool: escalate.id,
        instructions:
          'For a missing decision or invalidated strategy, use this tool with reason, question and criteria. Follow the routing protocol.',
      },
    }),
    ...(supplier && {
      delegation: {
        tool: supplier.id,
        instructions:
          'For a needed foreign public contract change, use this tool with the owner, criterion and evidence in reason. Follow the routing protocol and captured Team links.',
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
      'Add target arguments: pass another component as component, and for a non-research target pass its activity too. Consult retained reports first. End this activation after requesting the report; resume here with full findings, sources, evidence and uncertainty.',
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
      return [
        {
          component,
          activity: id,
          purpose: activity.purpose ?? 'Gather external evidence for a pending decision.',
        },
      ];
    });
  });
}

/** Describe the local work available to this actor without inviting read-only roles to edit. */
function localWork(actor: string, role: string) {
  if (actor === 'director')
    return 'Plan the assigned goal and route execution through accountable assignments.';
  if (actor === 'reviewer')
    return 'Assess the assigned specialty independently; route any needed correction to the accountable owner.';
  switch (role) {
    case 'systems-engineer':
    case 'designer':
    case 'technical-writer':
      return 'Correct local defects in this assignment.';
    case 'self-reviewer':
      return 'Review the assigned contribution and report findings; self-review is read-only.';
    case 'researcher':
      return 'Investigate the assigned question and return evidence; do not edit project files.';
    case 'reflector':
      return 'Reflect on the recorded contribution and propose evidence-linked improvements; do not change files.';
    case 'architect':
      return 'Assess the architecture and prepare an exact proposal; do not change files.';
    case 'planner':
      return 'Refine the assigned goal inventory and objectives; route implementation through later Direction or Architect work.';
    case 'release-engineer':
      return 'Prepare the release from verified staging evidence.';
    default:
      return 'Complete the local work within the captured grants.';
  }
}

function requestedIds(capture: Catalog, component: string, requester: string) {
  return (
    capture.components[component]?.activityFlow?.requested ??
    (component === requester ? ['research'] : [])
  );
}
