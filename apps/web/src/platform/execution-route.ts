/** Retain the execution and its owning project when linking directly to an agent run. */
export function executionRoute(path: string, project?: string, execution?: string) {
  const { pathname, searchParams } = new URL(path, 'https://arcnexus.invalid');
  if (execution && project) {
    searchParams.set('project', project);
    searchParams.set('execution', execution);
  } else {
    searchParams.delete('project');
    searchParams.delete('execution');
    searchParams.delete('receipt');
    searchParams.delete('goal');
  }
  const query = searchParams.toString();
  return query ? pathname + '?' + query : pathname;
}

export function executionAddress(location: string) {
  const { searchParams } = new URL(location, 'https://arcnexus.invalid');
  return {
    project: searchParams.get('project') ?? undefined,
    execution: searchParams.get('execution') ?? undefined,
    receipt: searchParams.get('receipt') ?? undefined,
    goal: searchParams.get('goal') ?? undefined,
  };
}

/** Address the same retained run in each of the collection's projections. */
export function executionPath(collection: string, execution: string) {
  return collection + '/' + encodeURIComponent(execution);
}
