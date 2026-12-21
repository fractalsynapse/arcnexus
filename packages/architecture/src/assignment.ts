import { assessmentSurvey } from './structure.js';
import { architectInvocation } from './architect-binding.js';
import { fixes } from './compact-proposal.js';
import type { Capture } from './catalog.js';
import { prepareArchitectureProposal } from './decode-proposal.js';
import { ArchitectureResponseError } from './proposal.js';
import type { HostTask } from '../../execution/src/index.js';
import { z } from 'zod';
import {
  assessmentComponent,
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
  previousResponse?: unknown,
) {
  const root = task.capture.project.knowledgeRoot ?? '.arc';
  const required = requiresOptimization(task, feedback);
  const general = required && architectInvocation(task, feedback).mode === 'general';
  return {
    milestone: 'Architecture assessment',
    acceptance: [],
    evidence: findings ? [findings] : [],
    assignment: {
      feedback,
      ...(general && { survey: assessmentSurvey(task.capture) }),
      responseRepair,
      previousResponse,
      correctionSchema: previousResponse === undefined ? undefined : z.toJSONSchema(correction),
      direction: directionPaths(task.capture, root),
      findings,
      answers: architectAnswers(task),
      response: responseShape(),
      optimizationSchema: optimizationSchema(task.capture, required),
      optimizationRequired: required,
    },
  };
}

/** Bind the advertised choices to this activation without mutating the reusable decoder. */
function optimizationSchema(capture: Capture, required: boolean) {
  const schema = required ? requiredImprovementAssessment : improvementAssessment;
  return z.toJSONSchema(schema, {
    reused: 'ref',
    override({ zodSchema, jsonSchema }) {
      if (zodSchema === assessmentComponent) jsonSchema.enum = Object.keys(capture.components);
    },
  });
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
    fixesInsteadOfChanges: z.toJSONSchema(fixes),
    proposal: {
      kind: 'proposal',
      baseline: 'exact captured Git revision',
      purpose: 'Concise outcome specific enough for a tracking issue title',
      consequences: ['Effects and tradeoffs'],
      missingCapability: prerequisiteExample,
      changes: [
        { path: 'guide path', content: 'UTF-8 content or null for deletion' },
        {
          path: 'guide path',
          expected: 'baseline',
          transform: { replace: [{ before: 'unique anchor', after: 'replacement' }] },
        },
      ],
    },
  };
}

const correction = z.strictObject({
  kind: z.literal('correction'),
  replacements: z
    .array(
      z.strictObject({
        path: z.array(z.union([z.string(), z.number().int().nonnegative()])).nonempty(),
        value: z.unknown(),
      }),
    )
    .nonempty(),
});

/** Replace only existing response fields. The normal decoder checks the entire result again. */
export function applyCorrection(previous: unknown, reply: unknown): unknown {
  if (!reply || typeof reply !== 'object' || !('kind' in reply) || reply.kind !== 'correction')
    return reply;
  const parsed = correction.safeParse(reply);
  if (!parsed.success) throw new ArchitectureResponseError(parsed.error.message);
  const repaired = structuredClone(previous);
  for (const { path, value } of parsed.data.replacements) {
    let node: unknown = repaired;
    for (const [index, key] of path.entries()) {
      if (
        !node ||
        typeof node !== 'object' ||
        !Object.hasOwn(node, key) ||
        Array.isArray(node) !== (typeof key === 'number')
      )
        throw new ArchitectureResponseError('Missing response field: ' + path.join('.'));
      const parent = node as Record<string, unknown>;
      if (index === path.length - 1) parent[key] = value;
      else node = parent[key];
    }
  }
  return repaired;
}

const commandGuidance = 'Architect proposes activity commands and scripts directly in changes.';
const prerequisiteKinds = z.enum(['parser', 'relation']);
const prerequisiteExample = {
  kind: prerequisiteKinds.options.join(' or '),
  id: 'Missing identifier only. ' + commandGuidance,
  need: 'blocked architecture revision',
  acceptance: 'observable capability result',
};
const capabilityRequest = z.strictObject({
  kind: prerequisiteKinds,
  id: z
    .string()
    .trim()
    .regex(/^[a-zA-Z_][a-zA-Z0-9_-]*$/),
  need: z.string().trim().min(1),
  acceptance: z.string().trim().min(1),
});

/** Limit newly authored assessment requests while preserving earlier reviewed assignment records. */
export function assessmentProposal(
  capture: Capture,
  value: Record<string, unknown>,
  feedback?: string,
) {
  if (Object.hasOwn(value, 'missingOperation'))
    throw new ArchitectureResponseError(commandGuidance);
  if (
    value.assignments !== undefined ||
    !z.tuple([]).optional().safeParse(value.implementation).success
  )
    throw new ArchitectureResponseError(
      'Director owns engineering assignments. Only a missing capability may be requested.',
    );
  const parsed = capabilityRequest.optional().safeParse(value.missingCapability);
  if (!parsed.success)
    throw new ArchitectureResponseError(
      commandGuidance + ' Invalid missingCapability: ' + parsed.error.message,
    );
  const request = parsed.data;
  if (request && declaredCapability(capture, request.id))
    throw new ArchitectureResponseError('Capability already declared: ' + request.id);
  return prepareArchitectureProposal(
    capture,
    { ...value, implementation: [] },
    feedback,
    undefined,
    request && JSON.stringify(request),
  );
}

function declaredCapability(capture: Capture, id: string) {
  const { environments, resources } = capture.project.capabilities;
  return (
    ['bash', 'sql'].includes(id) ||
    resources.includes(id) ||
    Object.values(environments).some(
      ({ commands, scripts }) => commands.includes(id) || scripts.includes(id),
    )
  );
}

function directionPaths(capture: Capture, root: string) {
  return capture.source.paths.filter(
    (path) => path.startsWith(root + '/goals/') || path.startsWith(root + '/objectives/'),
  );
}
