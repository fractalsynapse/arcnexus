import type { Context } from 'cordis';
import { z } from 'zod';
import type { Capture } from '../../architecture/src/index.js';
import { fileReads, fileListInput, fileItem } from '../../data/src/file-reads.js';
import { dataOperation, type DataScope } from '../../data/src/index.js';
import { guideMetadata } from './guide-metadata.js';
import { readGoal } from './inventory.js';
import { guideDirectory, guideIndex } from './guide-index.js';
import { guideSummaries, type GuideKind } from './guide-data.js';

export type ResolvePlanCapture = (
  scope: DataScope,
  revision?: string,
) => Capture | undefined | Promise<Capture | undefined>;

function describe(
  kind: GuideKind,
  { id, path, category }: { id: string; path: string; category?: string },
  content: string,
) {
  const fields = guideMetadata(content);
  if (kind === 'goals') fields.priority = readGoal(id, content).priority;
  return { id, path, category, ...fields };
}

/** Resolve exact project and file authorization before handling historical reads. */
function guideResources(kind: GuideKind, resolve: ResolvePlanCapture) {
  const open = async (scope: DataScope, expected?: string) => {
    const capture = await resolve(scope, expected);
    if (!capture || (expected !== undefined && expected !== capture.source.revision))
      throw new Error('Plan revision unavailable');
    return capture;
  };
  const locate = async (scope: DataScope, input: z.output<typeof fileItem>) => {
    const capture = await open(scope, input.revision);
    const entry = guideIndex(capture, kind).get(input.id);
    if (!entry) throw new Error('Plan file unavailable');
    return { capture, entry };
  };
  return { open, locate };
}

function listEntries(kind: GuideKind, capture: Capture, search = '') {
  const query = search.trim().toLocaleLowerCase();
  const dates = capture.source.fileDates?.(guideDirectory(capture, kind));
  return [...guideIndex(capture, kind).values()].flatMap((entry) => {
    const { content } = entry;
    if (
      query &&
      !entry.id.toLocaleLowerCase().includes(query) &&
      !entry.path.toLocaleLowerCase().includes(query) &&
      !content.toLocaleLowerCase().includes(query)
    )
      return [];
    return [{ ...describe(kind, entry, content), updated: dates?.get(entry.path) }];
  });
}

/** Publish independent guide collection, file and revision resources. */
function guides(kind: GuideKind, resolve: ResolvePlanCapture) {
  const { open, locate } = guideResources(kind, resolve);
  return {
    id: kind,
    operations: {
      list: guideList(kind, open),
      ...fileReads(async (scope, input) => {
        const { capture, entry } = await locate(scope, input);
        return {
          source: capture.source,
          path: entry.path,
          describe: (content) => describe(kind, entry, content),
        };
      }),
    },
  };
}

/** Publish the Planner-owned guide collections without invoking a planning workflow. */
export function plannerDataPlugin(resolve: ResolvePlanCapture) {
  return {
    inject: ['data'],
    /** Register both guide collections for the selected trusted project. */
    apply(context: Context) {
      context.effect(() => context.data.register(guides('goals', resolve)));
      context.effect(() => context.data.register(guides('objectives', resolve)));
    },
  };
}

function guideList(kind: GuideKind, open: ReturnType<typeof guideResources>['open']) {
  return dataOperation(fileListInput, guideSummaries, async (scope, input) => {
    const capture = await open(scope, input.revision);
    return {
      revision: capture.source.revision,
      root: guideDirectory(capture, kind),
      entries: listEntries(kind, capture, input.search),
    };
  });
}
