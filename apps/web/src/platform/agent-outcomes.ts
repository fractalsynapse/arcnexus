import { createElement as h } from 'react';
import { ResponseGroups, type ResponseGroup } from '../../../../packages/ui/src/index.js';
import type { ModelResponse } from '../../../../packages/coordination/src/execution-resources.js';
import { displayName } from './display-name.js';
import { ModelResponseLauncher } from './model-response-launcher.js';
import { actorRole } from './run-observation.js';

/** Group consecutive responses by agent so a return handoff stays at its recorded position. */
export function AgentOutcomes({ responses = [] }: { responses?: readonly ModelResponse[] }) {
  const groups: Array<
    Omit<ResponseGroup, 'responses'> & {
      component?: string;
      responses: ResponseGroup['responses'][number][];
    }
  > = [];
  for (const [index, response] of responses.entries()) {
    const { key, actor } = response;
    const component = actor?.component;
    const role = actorRole(actor);
    let group = groups.at(-1);
    if (!group || group.component !== component || group.role !== role) {
      group = {
        key,
        component,
        role,
        name: component ? displayName(component) : 'Unknown agent',
        responses: [],
      };
      groups.push(group);
    }
    group.responses.push({ key, content: responseLauncher(response, index + 1) });
  }
  return h(ResponseGroups, { groups });
}

function responseLauncher({ actor, message, timestamp }: ModelResponse, number: number) {
  return h(ModelResponseLauncher, { message, actor, finalResponse: { timestamp }, number });
}
