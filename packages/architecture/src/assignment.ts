import type { HostTask } from '../../execution/src/index.js';
import { z } from 'zod';
import {
  improvementAssessment,
  requiredImprovementAssessment,
  requiresOptimization,
} from './improvement.js';

/** Supply accepted guide references and retained findings without repeating captured profiles. */
export function architectAssignment(
  task: HostTask,
  feedback: string | undefined,
  findings: string | undefined,
  responseRepair?: string,
) {
  const root = task.capture.project.knowledgeRoot ?? '.arc';
  const required = requiresOptimization(task.capture);
  return {
    milestone: 'Architecture assessment',
    acceptance: [],
    evidence: findings ? [findings] : [],
    assignment: {
      feedback: feedback,
      responseRepair,
      direction: task.capture.source.paths.filter(
        (path) => path.startsWith(`${root}/goals/`) || path.startsWith(`${root}/objectives/`),
      ),
      findings,
      answers: architectAnswers(task),
      response: responseShape(),
      optimizationSchema: z.toJSONSchema(
        required ? requiredImprovementAssessment : improvementAssessment,
      ),
      optimizationRequired: required,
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
      interfaceAcceptance:
        'For a native gate on an earlier dependency, include its assignment ID, public contract, authoritative inputs, the point before which they are required, and the exact required consumer check and parameters. When both native scopes must run on a confirmed producer checkout before consumer implementation, also include checkpoint with exact consumer-owned fixturePaths and producerCheck using the same shape as check. Both check scopes must have captured native Compose grants.',
      instructions:
        'Resolve ownership against the captured Team before returning the batch. Give each changed boundary one nonoverlapping owned target, and put required runtime and public-interface suppliers before their consumers. A check of an existing boundary belongs in acceptance and does not require a file edit. For focused feedback, cover every requested outcome through a concrete assignment or a source-backed existing obligation. Use assignments for foreign-owned contracts and prerequisite implementation. Leave changes empty for assignment-only proposals. Each steward authors and receives approval for its own protected paths.',
    },
  };
}

const assignmentShape = {
  id: 'stable milestone ID',
  owner: 'accountable component ID',
  purpose: 'Approved outcome the steward will deliver',
  protectedPaths: ['Owned contracts or guides requiring the steward’s exact proposal'],
  implementationPaths: ['Owned source paths that will change as implementation evidence'],
  dependsOn: ['Earlier assignment IDs that must finish first'],
};
