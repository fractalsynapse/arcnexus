import {
  architectureFamily,
  standardDocumentsResource,
} from '../../../packages/architecture/src/file-draft.js';
import { architectureResumeRoute } from '../../../packages/commands/src/browser.js';
import {
  executionPhase,
  executionFileRoute,
  executionFilesRoute,
  executionResource,
  executionResponseRoute,
  type ExecutionPhase,
} from '../../../packages/coordination/src/execution-resources.js';

type Route = {
  path: string;
  resource: string;
  operation: string;
  method?: 'POST' | 'PATCH';
  parameter?: string;
  stream?: 'timeline' | 'commands' | 'receipt' | 'execution-changes';
  phase?: ExecutionPhase;
  query?: readonly string[];
};

const executionReads = [
  ...['outcome', 'metrics', 'tool-counts', 'token-history'].map((operation) => ({
    suffix: '/' + operation,
    operation,
    query: [],
  })),
  { suffix: executionResponseRoute, operation: 'agent-response', query: ['sequence'] },
  { suffix: executionFileRoute, operation: 'file', query: ['file', 'sequence', 'repository'] },
];

export const routes: readonly Route[] = [
  { path: '/history', resource: 'project-history', operation: 'catalog', query: [] },
  {
    path: '/history/findings',
    resource: 'project-history',
    operation: 'findings',
    query: ['key', 'component', 'status', 'attention'],
  },
  {
    path: '/history/survey',
    resource: 'project-history',
    operation: 'survey',
    query: ['component', 'activity', 'execution', 'after', 'through'],
  },
  {
    path: '/history/comparable-assessment',
    resource: 'project-history',
    operation: 'comparable-assessment',
    query: [
      'component',
      'activity',
      'execution',
      'revision',
      'profile',
      'model',
      'reasoning',
      'before',
      'comparison',
    ],
  },
  {
    path: '/history/search',
    resource: 'project-history',
    operation: 'search',
    query: ['kind', 'query', 'execution', 'after', 'through'],
  },
  {
    path: '/history/observations/{sequence}',
    resource: 'project-history',
    operation: 'observation',
    parameter: 'sequence',
    query: ['execution'],
  },
  {
    path: '/history/artifacts/{sequence}',
    resource: 'project-history',
    operation: 'artifact',
    parameter: 'sequence',
    query: ['execution', 'offset', 'length', 'encoding'],
  },
  { path: '/settings', resource: 'project-settings', operation: 'read', query: [] },
  {
    method: 'PATCH',
    path: '/settings',
    resource: 'project-settings',
    operation: 'update',
    query: [],
  },
  {
    path: '/operation-evidence/{sequence}',
    resource: 'operation-evidence',
    operation: 'read',
    parameter: 'sequence',
    query: ['execution'],
  },

  { path: '/commands', resource: 'workflow-requests', operation: 'list', query: [] },
  { path: '/commands/runs', resource: 'workflow-requests', operation: 'run-lanes', query: [] },
  {
    method: 'POST',
    path: '/commands',
    resource: 'workflow-requests',
    operation: 'create',
    query: [],
  },
  {
    path: '/commands/current',
    resource: 'workflow-requests',
    operation: 'current',
    query: [],
    stream: 'commands',
  },
  {
    path: '/commands/executions/{execution}',
    resource: 'workflow-requests',
    operation: 'execution',
    parameter: 'execution',
    query: [],
  },
  {
    path: '/commands/{id}',
    resource: 'workflow-requests',
    operation: 'read',
    parameter: 'id',
    query: [],
    stream: 'receipt',
  },
  {
    method: 'POST',
    path: '/commands/{id}/retry',
    resource: 'workflow-requests',
    operation: 'retry',
    parameter: 'id',
    query: [],
  },
  {
    method: 'POST',
    path: '/commands/{id}/cancel',
    resource: 'workflow-requests',
    operation: 'cancel',
    parameter: 'id',
    query: [],
  },
  {
    method: 'POST',
    path: '/commands/{id}/answer',
    resource: 'workflow-requests',
    operation: 'answer',
    parameter: 'id',
    query: [],
  },

  ...(['resume-status', 'resume'] as const).map((operation) => ({
    path: '/commands' + architectureResumeRoute,
    parameter: 'execution',
    resource: 'workflow-requests',
    operation,
    ...(operation === 'resume' && { method: 'POST' as const }),
    query: [],
  })),
  ...executionPhase.options.flatMap(executionRoutes),
  {
    path: '/architect-executions/{execution}/proposal',
    resource: executionResource('architect'),
    operation: 'proposal',
    parameter: 'execution',
    query: ['proposal'],
  },
  {
    path: '/inspection',
    resource: 'agent-inspection',
    operation: 'read',
    query: ['component', 'activity'],
  },
  {
    path: '/inspection/architect',
    resource: 'agent-inspection',
    operation: 'architect',
    query: [],
  },

  ...['goals', 'objectives', ...architectureFamily.options].flatMap(fileRoutes),
  ...fileDetailRoutes(standardDocumentsResource, ['definitionRevision']),
  {
    path: '/executions/{execution}/events',
    resource: 'execution-events',
    operation: 'read',
    parameter: 'execution',
    stream: 'timeline',
  },
];

function executionRoutes(phase: ExecutionPhase): Route[] {
  const resource = executionResource(phase);
  const path = '/' + resource;
  const detail = path + '/{execution}';
  const scoped = { parameter: 'execution', phase, query: [] };
  return [
    { path, resource, operation: 'list', query: [], stream: 'execution-changes', phase },
    { path: path + '/current', resource, operation: 'current', query: [] },
    ...runFileRoutes(phase, detail, resource),
    ...executionReads.map(({ suffix, ...read }) => ({
      path: detail + suffix,
      resource,
      parameter: scoped.parameter,
      ...read,
    })),
    {
      path: detail + '/context',
      resource: 'operation-evidence',
      operation: 'context',
      ...scoped,
    },
    {
      path: detail + '/events',
      resource: 'execution-events',
      operation: 'read',
      stream: 'timeline',
      ...scoped,
    },
  ];
}

function runFileRoutes(phase: ExecutionPhase, detail: string, resource: string): Route[] {
  return phase === 'run'
    ? [
        {
          path: detail + executionFilesRoute,
          resource,
          operation: 'files',
          parameter: 'execution',
          query: ['repository'],
        },
      ]
    : [];
}

function fileRoutes(resource: string): Route[] {
  const path = '/' + resource;
  return [
    { path, resource, operation: 'list', query: ['revision', 'search'] },
    ...fileDetailRoutes(resource),
  ];
}

function fileDetailRoutes(resource: string, selection: readonly string[] = []): Route[] {
  const path = '/' + resource + '/{id}';
  const detail = { resource, parameter: 'id' };
  const version = ['revision', ...selection, 'fileRevision'];
  return [
    { ...detail, path, operation: 'read', query: version },
    {
      ...detail,
      path: path + '/revisions',
      operation: 'revisions',
      query: ['revision', ...selection],
    },
    { ...detail, path: path + '/changes', operation: 'changes', query: version },
  ];
}

export function matchRoute(path: string, method?: string) {
  for (const route of routes) {
    if (method && (route.method ?? 'GET') !== method) continue;
    const pattern = new RegExp('^' + route.path.replace(/\{\w+\}/, '([^/]+)') + '$');
    const match = pattern.exec(path);
    if (match) return { route, binding: match[1] };
  }
}

export function routeInput(match: NonNullable<ReturnType<typeof matchRoute>>, url: URL) {
  const { route, binding } = match;
  const input: Record<string, unknown> = {};
  if (route.phase && route.stream !== 'execution-changes') input.phase = route.phase;
  if (route.parameter && binding) input[route.parameter] = decodeURIComponent(binding);
  if (route.stream === 'timeline') {
    for (const key of ['after', 'through']) {
      const cursor = url.searchParams.get(key);
      if (cursor !== null)
        input[key] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    }
  } else {
    for (const key of route.query ?? ['revision']) {
      const value = url.searchParams.get(key);
      if (value !== null) input[key] = value;
    }
  }
  return input;
}
