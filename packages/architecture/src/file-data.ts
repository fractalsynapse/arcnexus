import type { Context } from 'cordis';
import { parseDocument } from 'yaml';
import { dataOperation, type DataScope } from '../../data/src/index.js';
import { fileSummaries } from '../../data/src/file-data.js';
import { fileListInput, fileReads } from '../../data/src/file-reads.js';
import { splitMarkdown } from '../../foundation/src/markdown-document.js';
import { architectureFamily, type ArchitectureFamily } from './file-draft.js';
import { catalogRoot, definitionPath, type Capture } from './catalog.js';

type Resolve = (scope: DataScope, revision?: string) => Promise<Capture | undefined>;

function collection(capture: Capture, family: ArchitectureFamily) {
  return capture[family === 'execution-profiles' ? 'profiles' : family];
}

/** Register the captured architecture families as independent versioned collections. */
export function architectureFileDataPlugin(resolve: Resolve) {
  return {
    inject: ['data'],
    apply(context: Context) {
      for (const family of architectureFamily.options)
        context.effect(() =>
          context.data.register({ id: family, operations: operations(resolve, family) }),
        );
    },
  };
}

function operations(resolve: Resolve, family: ArchitectureFamily) {
  const open = async (scope: DataScope, revision?: string) => {
    const capture = await resolve(scope, revision);
    if (!capture || (revision && revision !== capture.source.revision))
      throw new Error('Architecture capture unavailable');
    return capture;
  };
  return {
    list: dataOperation(fileListInput, fileSummaries, async (scope, { revision, search }) => {
      const capture = await open(scope, revision);
      return { revision: capture.source.revision, entries: entries(capture, family, search) };
    }),
    ...fileReads(async (scope, { revision, id }) => {
      const capture = await open(scope, revision);
      const records = collection(capture, family);
      if (!Object.hasOwn(records, id)) throw new Error('Architecture file unavailable');
      const path = definitionPath(family, id);
      return {
        source: capture.source,
        path,
        describe: (content) => ({
          id,
          path,
          description: referencePurpose(capture, family, content),
        }),
      };
    }),
  };
}

/** Describe a reference from its own captured definition and linked standard. */
function referencePurpose({ source }: Capture, family: ArchitectureFamily, content: string) {
  if (family !== 'operations' && family !== 'standards') return;
  const definition = parseDocument(content);
  if (definition.errors.length) return;
  const purpose = definition.get('purpose');
  if (typeof purpose === 'string' && purpose.trim()) return purpose;
  if (family !== 'standards') return;
  const path = definition.get('document');
  if (typeof path !== 'string' || !source.paths.includes(path)) return;
  return splitMarkdown(source.read(path))
    .body.replace(/^#{1,6}[ \t]+.*$/gm, '')
    .split(/\r?\n[ \t]*\r?\n/)
    .map((paragraph) => paragraph.trim())
    .find(Boolean);
}

function entries(capture: Capture, family: ArchitectureFamily, search?: string) {
  const query = search?.trim().toLowerCase();
  const dates = capture.source.fileDates?.(catalogRoot + '/' + family);
  return Object.keys(collection(capture, family)).flatMap((id) => {
    const path = definitionPath(family, id);
    if (
      query &&
      !path.toLowerCase().includes(query) &&
      !capture.source.read(path).toLowerCase().includes(query)
    )
      return [];
    return [{ id, path, updated: dates?.get(path) }];
  });
}
