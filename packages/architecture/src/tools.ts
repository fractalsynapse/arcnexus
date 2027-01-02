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

export const workflowNames = Object.freeze({
  expect: 'arc-expect',
  edit: 'arc-edit',
  question: 'arc-question',
  supplier: 'arc-supplier',
  escalate: 'arc-escalate',
  research: 'arc-research request',
  archive: 'arc-research archive',
} satisfies Record<keyof typeof workflowInputs, string>);

export const workflowInputs = {
  expect: tool(
    'Use this client alone with an exact optional Testing command. Record the accepted criterion ID, exact first line of the predicted Node assertion and failing status. For sequence verification the Host replays the prediction after self-review. Set run to true for an additional immediate observation. A deferred receipt is not proof. For standalone checks the Host runs the command immediately.',
    {
      command: string,
      intent: string,
      assertion: string,
      status: { type: 'integer' },
      run: { type: 'boolean' },
    },
    ['command', 'intent', 'assertion', 'status'],
  ),
  edit: tool(
    'Apply and retain a checked edit to exactly one owned file. To replace a whole file supply path, expected current hash and actual replacement content; omit transform. Use null expected for creation and null content for deletion. A literal transform.replace needs one nonempty unique before anchor and its after text; empty anchors are refused. Source content must not acquire extra JSON escaping. To inspect a checkpointed deletion supply only path, expected null and historical true. Restore the returned text in a separate checked creation.',
    {
      path: string,
      expected: nullable,
      historical: { const: true },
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
    {
      owner: string,
      milestone: string,
      criterion: string,
      reason: string,
      question: string,
      distinctOutcome: {
        ...string,
        description: 'New result outside the existing assignments of this owner.',
      },
    },
    ['owner', 'milestone', 'reason'],
  ),
};
