import manifest from '../../../package.json' with { type: 'json' };
import { architectureTools } from './architecture-tools.js';
import type { Context } from 'cordis';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolRequest,
} from '@modelcontextprotocol/sdk/types.js';
import type { Data, DataScope } from '../../../packages/data/src/index.js';

const tools: Record<string, { resource: string; operation: string; description: string }> = {
  ...architectureTools,
  project_history_catalog: {
    resource: 'project-history',
    operation: 'catalog',
    description: 'Discover the searchable types in this project’s database history.',
  },
  search_project_history: {
    resource: 'project-history',
    operation: 'search',
    description: 'Find command receipts and retained observations by type, text, or execution.',
  },
  list_project_findings: {
    resource: 'project-history',
    operation: 'findings',
    description:
      'Read grouped project findings, their latest decisions, verified landings and observed effects.',
  },
  read_contribution_history: {
    resource: 'project-history',
    operation: 'strategies',
    description: 'Compare historical assignments, contribution costs, verification and outcomes.',
  },
  read_execution_economics: {
    resource: 'project-history',
    operation: 'economics',
    description: 'Read the observed execution path, supplier turnaround, checks and usage.',
  },
  read_architect_scorecard: {
    resource: 'project-history',
    operation: 'scorecard',
    description:
      'Read the retained Architecture Update scorecard including all attempts, verified delivery and Reflection.',
  },
  compare_project_assessment: {
    resource: 'project-history',
    operation: 'comparable-assessment',
    description:
      'Read a previous completed assessment and effort by revision relation and actor settings.',
  },
  survey_project_activity: {
    resource: 'project-history',
    operation: 'survey',
    description:
      'Survey attributable handoffs, repairs, verification, provider use and no-change assessments by component or activity.',
  },
  read_project_observation: {
    resource: 'project-history',
    operation: 'observation',
    description: 'Read a complete journal observation by execution and sequence.',
  },
  read_project_artifact: {
    resource: 'project-history',
    operation: 'artifact',
    description:
      'Read stored evidence bytes by execution and sequence, with an optional byte range.',
  },
  submit_workflow: {
    resource: 'workflow-requests',
    operation: 'create',
    description: 'Submit an authorized Plan, Run, Architect, or Refine request.',
  },
  current_workflow: {
    resource: 'workflow-requests',
    operation: 'current',
    description: 'Find your active workflow or most recent retained command receipt.',
  },
  list_workflows: {
    resource: 'workflow-requests',
    operation: 'list',
    description: 'List your independent and retained workflow receipts.',
  },
  retry_workflow: {
    resource: 'workflow-requests',
    operation: 'retry',
    description: "Retry this receipt's authorized, retained recovery checkpoint.",
  },
  read_workflow: {
    resource: 'workflow-requests',
    operation: 'read',
    description: 'Read the current state and execution identity of your submitted request.',
  },
  read_workflow_execution: {
    resource: 'workflow-requests',
    operation: 'execution',
    description: 'Resolve the authorized receipt for an exact retained execution.',
  },
  cancel_workflow: {
    resource: 'workflow-requests',
    operation: 'cancel',
    description: 'Cancel your submitted workflow.',
  },
  answer_workflow: {
    resource: 'workflow-requests',
    operation: 'answer',
    description: 'Answer the exact open question for your workflow request.',
  },

  architect_resume_status: {
    resource: 'workflow-requests',
    operation: 'resume-status',
    description: 'Check whether a failed Architect run can resume its exact approved delivery.',
  },
  resume_architect: {
    resource: 'workflow-requests',
    operation: 'resume',
    description: 'Resume the approved delivery of a failed Architect run.',
  },
  list_projects: {
    resource: 'projects',
    operation: 'list',
    description: 'List selectable projects.',
  },
  read_project: {
    resource: 'projects',
    operation: 'read',
    description: 'Read a verified project binding.',
  },
  read_project_settings: {
    resource: 'project-settings',
    operation: 'read',
    description: 'Read the documentation directories at the project’s captured revision.',
  },
  save_project_settings: {
    resource: 'project-settings',
    operation: 'update',
    description:
      'Save documentation directories for the next Plan run at the current project revision.',
  },
  probe_project: {
    resource: 'projects',
    operation: 'probe',
    description: 'Verify repository reachability without changing the selected revision.',
  },
  import_project: {
    resource: 'projects',
    operation: 'create',
    description: 'Import an authorized project.',
  },
  refresh_project: {
    resource: 'projects',
    operation: 'update',
    description: 'Verify and refresh a project at its expected revision.',
  },
  retire_project: {
    resource: 'projects',
    operation: 'delete',
    description: 'Retire a project selection.',
  },
  inspect: {
    resource: 'agent-inspection',
    operation: 'read',
    description:
      'Inspect the exact Agent prompt and allowed operations at the pinned project revision.',
  },
  list_goals: {
    resource: 'goals',
    operation: 'list',
    description: 'List standing goals at an approved project revision.',
  },
  read_goal: {
    resource: 'goals',
    operation: 'read',
    description: 'Read a standing goal at an approved project revision.',
  },
  list_objectives: {
    resource: 'objectives',
    operation: 'list',
    description: 'List objective records at an approved project revision.',
  },
  read_objective: {
    resource: 'objectives',
    operation: 'read',
    description: 'Read an objective record at an approved project revision.',
  },
  read_current_plan: {
    resource: 'plan-executions',
    operation: 'current',
    description: 'Read the latest retained Plan execution reference.',
  },
  read_plan_outcome: {
    resource: 'plan-executions',
    operation: 'outcome',
    description: 'Read the recorded outcome for a pinned Plan execution.',
  },
  read_plan_metrics: {
    resource: 'plan-executions',
    operation: 'metrics',
    description: 'Read measured elapsed time and token usage for a pinned Plan.',
  },
  read_plan_tool_counts: {
    resource: 'plan-executions',
    operation: 'tool-counts',
    description: 'Read observed tool frequency for a pinned Plan execution.',
  },
  read_operation_evidence: {
    resource: 'operation-evidence',
    operation: 'read',
    description: 'Read recorded complete tool inputs and outputs for a selected timeline event.',
  },
  read_execution_timeline: {
    resource: 'execution-events',
    operation: 'read',
    description: 'Replay retained execution events after a scoped cursor.',
  },
} as const;

const legacyRetryTool = 'retry_workflow_integration';

declare module 'cordis' {
  interface Context {
    operatorMcp: (scope: DataScope) => Server;
  }
}

/** Publish only the Data operations available to the authenticated session. */
async function list(data: Data, scope: DataScope) {
  const descriptions = await data.describe(scope);
  return Object.entries(tools).flatMap(([name, tool]) => {
    const definition = descriptions.find(
      ({ resource, operation }) => tool.resource === resource && tool.operation === operation,
    );
    if (!definition) return [];
    return [
      {
        name,
        description: tool.description,
        inputSchema: { ...definition.input, type: 'object' as const },
        outputSchema: { ...definition.output, type: 'object' as const },
      },
    ];
  });
}

async function call(data: Data, scope: DataScope, params: CallToolRequest['params']) {
  const name = params.name === legacyRetryTool ? 'retry_workflow' : params.name;
  const tool = Object.hasOwn(tools, name) ? tools[name] : undefined;
  if (!tool)
    return { isError: true, content: [{ type: 'text' as const, text: 'Tool unavailable.' }] };
  try {
    const result = await data.invoke(scope, tool.resource, tool.operation, params.arguments ?? {});
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(result) }],
      structuredContent: result as Record<string, unknown>,
    };
  } catch (error) {
    console.error('MCP operation failed:', error);
    return {
      isError: true,
      content: [{ type: 'text' as const, text: 'Requested project data is unavailable.' }],
    };
  }
}

/** Compose an operator MCP protocol endpoint for one verified project. */
function server(data: Data, scope: DataScope) {
  const endpoint = new Server(
    { name: 'arcnexus-operator', version: manifest.version },
    { capabilities: { tools: {} } },
  );
  endpoint.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: await list(data, scope),
  }));
  endpoint.setRequestHandler(CallToolRequestSchema, ({ params }) => call(data, scope, params));
  return endpoint;
}

export const operatorMcpPlugin = {
  inject: ['data'],
  /** Bind sessions to the same Data service as the REST adapter. */
  apply(context: Context) {
    context.provide('operatorMcp', (scope: DataScope) => server(context.data, scope));
  },
};

export { operatorMcpHttp } from './http.js';
