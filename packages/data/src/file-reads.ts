import { z } from 'zod';
import { dataOperation, type DataScope } from './index.js';
import { fileDifference, fileDocument, fileHistory, type FileEntry } from './file-data.js';

const revision = z.string().optional();
export const fileListInput = z.strictObject({ revision, search: z.string().optional() });
export const fileItem = z.strictObject({ revision, id: z.string() });
const linkedItem = fileItem.extend({ definitionRevision: revision });

interface FileVersions {
  revisions: readonly { revision: string; updated: string }[];
  read(revision: string): string;
}
interface FileSource {
  revision: string;
  read(path: string): string;
  fileHistory?(path: string): FileVersions;
}
interface LocatedFile {
  source: FileSource;
  path: string;
  describe(content: string): FileEntry;
}

/** Resolve a file through its owning collection, then use one pinned Git read path. */
export function fileReads(
  locate: (scope: DataScope, input: z.output<typeof linkedItem>) => Promise<LocatedFile>,
  options?: { linkedDefinition: true },
) {
  const item = options?.linkedDefinition ? linkedItem : fileItem;
  const readInput = item.extend({ fileRevision: revision });
  return {
    read: dataOperation(readInput, fileDocument, async (scope, input) => {
      const { source, path, describe } = await locate(scope, input);
      const content = contentAt(source, path, input.fileRevision);
      return { revision: source.revision, entry: describe(content), content };
    }),
    revisions: dataOperation(item, fileHistory, async (scope, input) => {
      const { source, path } = await locate(scope, input);
      return { revisions: [...(source.fileHistory?.(path).revisions ?? [])] };
    }),
    changes: dataOperation(readInput, fileDifference, async (scope, input) => {
      const { source, path } = await locate(scope, input);
      const history = source.fileHistory?.(path);
      const after = contentAt(source, path, input.fileRevision, history);
      const index =
        input.fileRevision && input.fileRevision !== source.revision
          ? (history?.revisions.findIndex(({ revision }) => revision === input.fileRevision) ?? -1)
          : 0;
      const previous = history?.revisions[index + 1]?.revision;
      return { path, after, before: previous ? history!.read(previous) : '' };
    }),
  };
}

function contentAt(source: FileSource, path: string, revision?: string, history?: FileVersions) {
  if (!revision || revision === source.revision) return source.read(path);
  const versions = history ?? source.fileHistory?.(path);
  if (!versions) throw new Error('File history unavailable');
  return versions.read(revision);
}
