import { createElement as h } from 'react';
import { ResponseGroups, type ResponseGroup } from '../../../../packages/ui/src/index.js';
import {
  executionResponsePath,
  type ModelResponseReference,
} from '../../../../packages/coordination/src/execution-resources.js';
import { displayName } from './display-name.js';
import { ModelResponseLauncher } from './model-response-launcher.js';
import { actorRole } from './run-observation.js';
import { useExecution } from './execution-scope.js';

type Group = Omit<ResponseGroup, 'responses'> & {
  component?: string;
  responses: ResponseGroup['responses'][number][];
};

/** Group consecutive responses by agent so a return handoff stays at its recorded position. */
export function AgentOutcomes({
  responses = [],
}: {
  responses?: readonly ModelResponseReference[];
}) {
  const { detail } = useExecution();
  if (!detail) return null;
  return h(ResponseGroups, { key: detail, groups: responseHandoffs(responses, detail) });
}

function responseHandoffs(responses: readonly ModelResponseReference[], detail: string): Group[] {
  const groups: Group[] = [];
  const handoffs = new Map<string, number>();
  for (const [index, response] of responses.entries()) {
    const { sequence: key, actor } = response;
    const component = actor?.component;
    const role = actorRole(actor);
    let group = groups.at(-1);
    if (!group || group.component !== component || group.role !== role) {
      group = responseHandoff(handoffs, role, component);
      groups.push(group);
    }
    const activity = actor?.activity;
    group.responses.push({
      key,
      activity: activity ? { key: activity, name: displayName(activity) } : undefined,
      content: responseLauncher(response, detail, index + 1),
    });
  }
  return groups;
}

function responseHandoff(
  handoffs: Map<string, number>,
  role: Group['role'],
  component?: string,
): Group {
  const steward = JSON.stringify([component, role]);
  const visit = (handoffs.get(steward) ?? 0) + 1;
  handoffs.set(steward, visit);
  return {
    key: steward + ':' + visit,
    component,
    role,
    name: component ? displayName(component) : 'Unknown agent',
    responses: [],
  };
}

function responseLauncher(
  { actor, sequence, timestamp }: ModelResponseReference,
  detail: string,
  number: number,
) {
  return h(ModelResponseLauncher, {
    path: executionResponsePath(detail, sequence),
    fileScope: { detail, sequence },
    actor,
    finalResponse: { timestamp },
    number,
  });
}
