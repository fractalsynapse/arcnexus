import { agentRoutes } from '../plugins/workspace-plugin.js';
import { executionAddress, executionRoute } from './execution-route.js';

export const runOverviewPath = agentRoutes.run.path;
export const runExecutionPath = runOverviewPath + 'execution/';
export const runFilePath = runOverviewPath + 'file/';

export function runExecutionLink(project: string, execution?: string | null, receipt?: string) {
  if (execution) return executionRoute(runExecutionPath, project, execution);
  if (receipt) return runExecutionPath + '?' + new URLSearchParams({ project, receipt });
  return runOverviewPath;
}

export function isPriorExecutionLink(location: string) {
  return (
    location.split('?')[0] === runOverviewPath && Boolean(executionAddress(location).execution)
  );
}

export function runGoalLink(project: string, goal: string) {
  return runExecutionPath + '?' + new URLSearchParams({ project, goal });
}

export function runFileLink(project: string, execution: string, file: string, repository: boolean) {
  const query = new URLSearchParams({ project, execution, file });
  if (repository) query.set('repository', 'true');
  return runFilePath + '?' + query;
}

export function runFileAddress(path: string) {
  const { searchParams } = new URL(path, 'https://arcnexus.invalid');
  return {
    ...executionAddress(path),
    file: searchParams.get('file') ?? undefined,
    repository: searchParams.get('repository') === 'true',
  };
}

export function goalFilePath(root: string, goal: string, revision: string) {
  return root + '/goals/' + encodeURIComponent(goal) + '?revision=' + encodeURIComponent(revision);
}
