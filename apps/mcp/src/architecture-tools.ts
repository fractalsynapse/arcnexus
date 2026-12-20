import {
  architectureFamilies,
  architectureFamily,
  standardDocumentsResource,
} from '../../../packages/architecture/src/file-draft.js';
import { executionResource } from '../../../packages/coordination/src/execution-resources.js';

const files = architectureFamily.options.flatMap((resource) => {
  const name = resource.replaceAll('-', '_');
  const label = architectureFamilies[resource].toLowerCase();
  return [
    ['list_' + name, { resource, operation: 'list', description: 'List captured ' + label + '.' }],
    [
      'read_' + name + '_file',
      { resource, operation: 'read', description: 'Read a captured file from ' + label + '.' },
    ],
  ] as const;
});

const resource = executionResource('architect');

/** Expose the same scoped catalogue and proposal reads as the REST gateway. */
export const architectureTools: Record<
  string,
  { resource: string; operation: string; description: string }
> = {
  ...Object.fromEntries(files),
  read_standard_markdown: {
    resource: standardDocumentsResource,
    operation: 'read',
    description: 'Read the linked Markdown of a standard at a captured revision.',
  },
  list_architect_executions: {
    resource,
    operation: 'list',
    description: 'List retained Architect executions for this project.',
  },
  read_architect_outcome: {
    resource,
    operation: 'outcome',
    description: 'Read the outcome of a pinned Architect execution.',
  },
  read_architect_metrics: {
    resource,
    operation: 'metrics',
    description:
      'Read time, tokens, coverage, guide changes and recorded effects for an Architect execution.',
  },
  read_architecture_proposal: {
    resource,
    operation: 'proposal',
    description: 'Read the exact batch for a retained Architect proposal.',
  },
};
