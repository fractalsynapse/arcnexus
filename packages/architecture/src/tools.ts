import { z } from 'zod';
import { humanQuestionInput } from './browser.js';

const string = { type: 'string' } as const;
const nullable = { type: ['string', 'null'] } as const;

/** Keep the advertised and enforced tool shapes at one source. */
function tool(
  description: string,
  properties: Record<string, object | boolean>,
  required: string[] = [],
) {
  return {
    description,
    inputSchema: { type: 'object' as const, properties, required, additionalProperties: false },
  };
}

const definitions = {
  read: tool(
    'Read a complete project file or retained evidence. Returns literal source below its path/hash header and exact path, sha256 and text structured fields. Use source text as written, without adding JSON escaping.',
    {
      path: string,
      offset: { type: 'integer', minimum: 0 },
    },
    ['path'],
  ),
  list: tool('List one project directory. Use . for the project root.', { path: string }, ['path']),
  history: tool('Read recorded observations from the current execution by sequence range.', {
    after: { type: 'string', pattern: '^[1-9][0-9]*$' },
    through: { type: 'string', pattern: '^[1-9][0-9]*$' },
  }),
  projectHistory: tool(
    'Discover and read project history through the project Data resource.',
    {
      action: {
        type: 'string',
        enum: [
          'catalog',
          'search',
          'findings',
          'survey',
          'comparable-assessment',
          'observation',
          'artifact',
        ],
      },
      input: { type: 'object', additionalProperties: true },
    },
    ['action'],
  ),
  edit: tool(
    'Apply and retain a checked edit to exactly one owned file. To replace a whole file supply path, expected current hash and actual replacement content; omit transform. Use null expected for creation and null content for deletion. A literal transform.replace needs one nonempty unique before anchor and its after text; empty anchors are refused. Source content must not acquire extra JSON escaping.',
    {
      path: string,
      expected: nullable,
      content: nullable,
      transform: {
        type: 'object',
        additionalProperties: false,
        properties: {
          format: { type: 'boolean' },
          replace: {
            type: 'object',
            additionalProperties: false,
            required: ['before', 'after'],
            properties: { before: string, after: string },
          },
        },
      },
    },
    ['path', 'expected'],
  ),
  archive: tool(
    'Archive one retained reusable research report owned by this component.',
    { id: string },
    ['id'],
  ),
  question: tool(
    'Open a human clarification gate. Ask one plain-language question that states the decision. Put essential background in details.context and give distinct actionable responses in details.choices when the decision has clear options. The operator can write in another answer. Keep diagnostics and long receipts in evidence. End the current response once the request is recorded.',
    z.toJSONSchema(humanQuestionInput).properties!,
    ['question'],
  ),
  research: tool(
    'Request a declared read-only activity for a decision and end the current response. Activity defaults to research and component defaults to your own. Only the Director may specify another component. The host resumes this activity with the report.',
    { question: string, decision: string, activity: string, component: string },
    ['question', 'decision'],
  ),
  escalate: tool(
    'Ask Direction for a decision on missing information or an invalidated assumption. Give the relevant evidence in reason and name the affected criterion IDs when known. End the current response once recorded.',
    { reason: string, question: string, criteria: { type: 'array', items: string } },
    ['reason', 'question'],
  ),
  supplier: tool(
    'Request an owning component contribution through Direction and end the current response. To reuse a known supplier milestone, supply its accepted criterion covering the requested change.',
    { owner: string, milestone: string, criterion: string, reason: string, question: string },
    ['owner', 'milestone', 'reason'],
  ),
  check: tool(
    'Request this captured check against the current steward work and declare whether it should pass or fail. The host retains the exact exit status and log.',
    { expected: { type: 'string', enum: ['pass', 'fail'] } },
    ['expected'],
  ),
};

export type OperationHandler = keyof typeof definitions;

/** A declaration can be reviewed while its handler is still a delivery prerequisite. */
export class OperationHandlerUnavailable extends Error {}

/** Bind a captured operation ID to a known local handler and its exact input shape. */
export function operationTool(name: string, handler: string) {
  if (!Object.hasOwn(definitions, handler))
    throw new OperationHandlerUnavailable(`Unknown MCP handler ${handler} for ${name}`);
  return {
    name,
    handler: handler as OperationHandler,
    ...definitions[handler as OperationHandler],
  };
}

/** Approve captured reads and networkless commands whose writes stay inside the check overlay. */
export function isReadOnlyOperation(operation: {
  tool?: string;
  command?: string;
  network?: boolean;
  testStack?: { action: string; serviceParameter?: string };
  parameterValues?: Record<string, unknown>;
}) {
  const stack = operation.testStack;
  if (
    stack &&
    (stack.action !== 'exec' || operation.parameterValues?.[stack.serviceParameter ?? ''] !== '')
  )
    return false;
  if (operation.tool === 'check') return Boolean(operation.command && operation.network === false);
  return (
    !operation.command &&
    ['read', 'list', 'history', 'projectHistory'].includes(operation.tool ?? '')
  );
}

/** Permit independent reads, handoffs and confined checks without editing or publication. */
export function isAssessmentOperation(operation: Parameters<typeof isReadOnlyOperation>[0]) {
  return (
    isReadOnlyOperation(operation) ||
    (!operation.command && ['question', 'research'].includes(operation.tool ?? ''))
  );
}
