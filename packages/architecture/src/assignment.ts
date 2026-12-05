import type { HostTask } from '../../execution/src/index.js';

/** Supply accepted guide references and retained findings without repeating captured profiles. */
export function architectAssignment(
  task: HostTask,
  feedback: string | undefined,
  findings: string,
  responseRepair?: string,
) {
  const root = task.capture.project.knowledgeRoot ?? '.arc';
  return {
    milestone: 'Architecture assessment',
    acceptance: [],
    evidence: [findings],
    assignment: {
      feedback: feedback,
      responseRepair,
      direction: task.capture.source.paths.filter(
        (path) => path.startsWith(`${root}/goals/`) || path.startsWith(`${root}/objectives/`),
      ),
      findings,
      answers: architectAnswers(task),
      response: responseShape(),
    },
  };
}

/** Preserve the complete answer and its host evidence instead of reducing it to a status. */
function architectAnswers(task: HostTask) {
  return task
    .observations<{
      projectReply?: {
        answer: string;
        scope: string;
        question: string;
        owner: string;
        evidence: readonly string[];
      };
    }>()
    .flatMap(({ projectReply }) => (projectReply ? [projectReply] : []));
}

/** Describe assessment outputs while leaving research and questions to the mapped MCP tools. */
function responseShape() {
  return {
    format: 'Return exactly one JSON object. Do not use Markdown fences or YAML.',
    noChange: {
      kind: 'no-change',
      summary: 'Explain alignment with accepted direction and findings',
      evidence: [{ path: 'captured path', quote: 'exact source excerpt' }],
    },
    proposal: {
      kind: 'proposal',
      purpose: 'Concise outcome specific enough for a tracking issue title',
      consequences: ['Effects and tradeoffs'],
      implementation: ['Prerequisite implementation outcomes, or an empty list'],
      changes: [
        {
          path: 'Architect-owned guide path',
          content: 'Complete UTF-8 content, or null for deletion',
        },
      ],
      assignments: [assignmentShape],
      instructions:
        'Resolve ownership against the captured Team before returning the batch. Give each changed boundary one nonoverlapping owned target, and put required runtime and public-interface suppliers before their consumers. If a supplier must register an interface exported by an unfinished producer, give the existing supplier one handoff. Name the earlier producer dependency, its implementation activity, exact paths it commits before the handoff, and required checks from the producer that need the assembled changes. Use this only when the supplier has a declared compatibility sequence and needs no protected edits. Do not create a second assignment to register the same change. A check of an existing boundary belongs in acceptance and does not require a file edit. For focused feedback, cover every requested outcome through a concrete assignment or a source-backed existing obligation. Use assignments for foreign-owned contracts and prerequisite implementation. Leave changes empty for assignment-only proposals. Each steward authors and receives approval for its own protected paths.',
    },
  };
}

const assignmentShape = {
  id: 'stable milestone ID',
  owner: 'accountable component ID',
  purpose: 'Approved outcome the steward will deliver',
  protectedPaths: ['Owned contracts or guides requiring the steward’s exact proposal'],
  implementationPaths: ['Owned source paths that will change as implementation evidence'],
  dependsOn: ['Earlier assignment IDs that must finish first, or the producer named by handoff'],
  handoff: {
    from: 'Earlier producer assignment ID',
    activity: 'Producer activity that commits and hands off the shared interface',
    paths: ['Exact producer implementation paths that must change before the handoff'],
    checks: ['Required producer operation IDs that run on the assembled contribution'],
  },
};
