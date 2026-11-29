import { architectureFamily } from '../../../../packages/architecture/src/file-draft.js';
import { createElement as h, useDeferredValue, useState } from 'react';
import { GuideFilters, type GuideFilter } from './guide-filters.js';
import { GuideList } from './guide-list.js';
import {
  guideRelativePath,
  guideRoot,
  type Guide,
  type GuideCollection,
  type FileFamily,
} from './guide.js';
import { useExecution } from './execution-scope.js';
import { deliveredPlanRevision, type PlanOutcome } from './plan-outcome.js';
import { useResource } from './resource.js';

const fileFamilies: Record<'plan' | 'architect', readonly FileFamily[]> = {
  plan: ['goals', 'objectives'],
  architect: architectureFamily.options,
};

const initial: GuideFilter = {
  kind: 'goals',
  order: 'priority',
  search: '',
  topics: [],
  changed: false,
};

/** Mount the visible collection and keep guide bodies behind the file route. */
export function GuideDisplay() {
  const { project, filter, update, families, heading, files, changed, error, historical } =
    useFileExplorer();
  if (!project) return h('p', null, 'Select a project to view ' + heading + '.');
  const entries = files.value?.entries ?? [];
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(GuideFilters, {
      filter,
      families,
      topics: [...new Set(entries.flatMap((entry) => entry.topics ?? []))].sort(),
      update,
    }),
    error && h('p', { role: 'alert' }, error),
    files.value
      ? h(GuideList, {
          entries: visibleGuides(entries, filter, changed),
          kind: filter.kind,
          heading,
          root: files.value.root ?? guideRoot(filter.kind, entries[0]),
          filter: filterKey(filter),
          project: project.id,
          revision: historical ? files.value.revision : undefined,
          changed,
        })
      : !error && h('p', { role: 'status' }, 'Loading ' + heading + '…'),
  );
}

function filterKey({ search, topics, changed }: GuideFilter) {
  if (search.trim() || topics.length || changed) return JSON.stringify([search, topics, changed]);
}

function useFileExplorer() {
  const execution = useExecution();
  const { project, phase, label } = execution;
  const families = fileFamilies[phase];
  const [filter, update] = useState(() => ({ ...initial, kind: families[0]! }));
  return {
    project,
    filter,
    update,
    families,
    heading: label.title + ' files',
    ...useGuideCollection(execution, filter),
  };
}

function visibleGuides(entries: Guide[], filter: GuideFilter, changed: ReadonlySet<string>) {
  return entries
    .filter(
      (entry) =>
        filter.topics.every((topic) => entry.topics?.includes(topic)) &&
        (!filter.changed || changed.has(entry.path)),
    )
    .sort((left, right) => compare(left, right, filter.order));
}

function compare(left: Guide, right: Guide, order: GuideFilter['order']) {
  const alphabetical = guideRelativePath(left).localeCompare(guideRelativePath(right));
  if (order === 'name') return alphabetical;
  if (order === 'updated')
    return (right.updated ?? '').localeCompare(left.updated ?? '') || alphabetical;
  return (left.priority ?? Infinity) - (right.priority ?? Infinity) || alphabetical;
}

function useGuideCollection(scope: ReturnType<typeof useExecution>, filter: GuideFilter) {
  const { project, root, entries, selected, recorded, detail, refresh } = scope;
  const search = useDeferredValue(filter.search);
  const outcome = useResource<PlanOutcome>(
    detail && detail + '/outcome',
    refresh,
    recorded?.attempt,
  );
  const historical = Boolean(selected && selected !== entries?.[0]?.execution);
  const historicalRevision =
    outcome.value && (deliveredPlanRevision(outcome.value) ?? recorded?.revision);
  const revision = historical ? historicalRevision : project?.revision;
  const query = new URLSearchParams({ revision: revision ?? '', ...(search.trim() && { search }) });
  const files = useResource<GuideCollection>(
    root && revision ? root + '/' + filter.kind + '?' + query : undefined,
  );
  return {
    files,
    historical,
    changed: new Set(outcome.value?.changedPaths),
    error: files.error ?? (historical || filter.changed ? outcome.error : undefined),
  };
}
