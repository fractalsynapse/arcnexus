import type { ContentPatch } from '../../foundation/src/index.js';
import { catalogRoot, captureProject, type Capture } from './catalog.js';
import { definitionIssues } from './catalog-schema.js';
import { architectureFamily } from './file-draft.js';
import { validateCapture } from './validation.js';
import { OperationHandlerUnavailable } from './tools.js';
import { ArchitectureResponseError } from './proposal.js';

/** Resolve all changed definitions together before an exact proposal can be reviewed. */
export function validateProposalCatalog(capture: Capture, files: readonly ContentPatch[]) {
  const changes = files.filter(({ path }) => path.startsWith(catalogRoot + '/'));
  if (!changes.length) return;
  try {
    for (const { path, content } of changes) {
      const [family, filename] = path.slice(catalogRoot.length + 1).split('/');
      const kind = architectureFamily.safeParse(family);
      if (!kind.success || !filename || content === null || path.endsWith('.md')) continue;
      const issues = definitionIssues(kind.data, filename.replace(/\.yaml$/, ''), content);
      if (issues.length) throw new Error(path + ': ' + issues.join('\n'));
    }
    validateCapture(captureProject(overlay(capture, files)));
  } catch (error) {
    if (error instanceof OperationHandlerUnavailable) return;
    throw new ArchitectureResponseError((error as Error).message);
  }
}

/** Read candidate definitions without changing the active tree or its authority. */
export function overlay(
  { source }: Pick<Capture, 'source'>,
  files: readonly ContentPatch[],
): Capture['source'] {
  const changes = new Map(files.map(({ path, content }) => [path, content]));
  const regular = new Set(source.files ?? source.paths);
  const paths = [...new Set([...source.paths, ...changes.keys()])].filter(
    (path) => changes.get(path) !== null,
  );
  return {
    ...source,
    paths,
    files: paths.filter((path) => changes.has(path) || regular.has(path)),
    read(path: string) {
      const proposed = changes.get(path);
      if (proposed === null) throw new Error('Removed definition: ' + path);
      return proposed ?? source.read(path);
    },
  };
}
