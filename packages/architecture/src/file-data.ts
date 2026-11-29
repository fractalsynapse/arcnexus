import type { Context } from 'cordis';
import { parseDocument } from 'yaml';
import { dataOperation, type DataScope } from '../../data/src/index.js';
import { fileSummaries } from '../../data/src/file-data.js';
import { fileListInput, fileReads } from '../../data/src/file-reads.js';
import { splitMarkdown } from '../../foundation/src/markdown-document.js';
import {
  architectureFamily,
  standardDocumentsResource,
  type ArchitectureFamily,
} from './file-draft.js';
import { catalogDirectory } from './catalog-paths.js';
import { definitionPath, type Capture } from './catalog.js';

import {
  standardDocumentOwner,
  standardDocumentSource,
  standardMarkdownPath,
} from './standard-document.js';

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
      context.effect(() =>
        context.data.register({
          id: standardDocumentsResource,
          operations: standardReads(resolve),
        }),
      );
    },
  };
}

function operations(resolve: Resolve, family: ArchitectureFamily) {
  return {
    list: dataOperation(fileListInput, fileSummaries, async (scope, { revision, search }) => {
      const capture = await openCapture(resolve, scope, revision);
      return {
        revision: capture.source.revision,
        root: catalogDirectory(family),
        entries: entries(capture, family, search),
      };
    }),
    ...fileReads(async (scope, { revision, id }) => {
      const capture = await openCapture(resolve, scope, revision);
      const records = collection(capture, family);
      if (!Object.hasOwn(records, id)) throw new Error('Architecture file unavailable');
      const path = definitionPath(family, id);
      return {
        source: capture.source,
        path,
        describe: (content) => ({ id, path, ...referenceInfo(capture, family, content) }),
      };
    }),
  };
}

/** Resolve project capture and scope before following any linked standard or file history. */
async function openCapture(resolve: Resolve, scope: DataScope, revision?: string) {
  const capture = await resolve(scope, revision);
  if (!capture || (revision && revision !== capture.source.revision))
    throw new Error('Architecture capture unavailable');
  return capture;
}

function standardReads(resolve: Resolve) {
  return fileReads(
    async (scope, { id, revision, definitionRevision }) => {
      const capture = await openCapture(resolve, scope, revision);
      const { source, path } = standardDocumentSource(capture, id, definitionRevision);
      const owner = !definitionRevision && standardDocumentOwner(capture, path);
      return {
        source,
        path,
        describe: () => ({ id, path, editable: Boolean(owner) }),
      };
    },
    { linkedDefinition: true },
  );
}

/** Describe a captured reference and its linked Markdown from the same YAML parse. */
function referenceInfo({ source }: Capture, family: ArchitectureFamily, content: string) {
  if (family !== 'operations' && family !== 'standards') return;
  const definition = parseDocument(content);
  if (definition.errors.length) return;
  const purpose = definition.get('purpose');
  const path = family === 'standards' ? definition.get('document') : undefined;
  const description =
    typeof purpose === 'string' && purpose.trim()
      ? purpose
      : typeof path === 'string' && source.paths.includes(path)
        ? standardExcerpt(source.read(path))
        : undefined;
  return { document: standardMarkdownPath(path), description };
}

function standardExcerpt(content: string) {
  return splitMarkdown(content)
    .body.replace(/^#{1,6}[ \t]+.*$/gm, '')
    .split(/\r?\n[ \t]*\r?\n/)
    .map((paragraph) => paragraph.trim())
    .find(Boolean);
}

function entries(capture: Capture, family: ArchitectureFamily, search?: string) {
  const query = search?.trim().toLowerCase();
  const dates = capture.source.fileDates?.(catalogDirectory(family));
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
