import {
  architectureFamily,
  architectureFamilies,
  type ArchitectureFamily,
} from '../../../../packages/architecture/src/file-draft.js';
import type { Guide, GuideKind } from '../../../../packages/planner/src/guide-data.js';
export type {
  Guide,
  GuideCollection,
  GuideDifference,
  GuideFile,
  GuideHistory,
  GuideKind,
  GuideRevision,
} from '../../../../packages/planner/src/guide-data.js';

export const planFilesPath = '/plan/files/';
export const architectFilesPath = '/architect/files/';
export type FileFamily = GuideKind | ArchitectureFamily;
export type FileRoute = { id: string; project?: string; revision?: string } & (
  | { phase: 'plan'; kind: GuideKind }
  | { phase: 'architect'; kind: ArchitectureFamily; document?: true; definitionRevision?: string }
);

export function guideRoute(path: string) {
  const route = fileRoute(path);
  return route?.phase === 'plan' ? route : undefined;
}

/** Decode a file link and bind its family to the owning workspace. */
export function fileRoute(path: string): FileRoute | undefined {
  const address = new URL(path, 'https://arcnexus.invalid');
  const match = /^\/(plan|architect)\/files\/([a-z-]+)\/([a-z0-9][a-z0-9-]*)\/?$/.exec(
    address.pathname,
  );
  if (!match) return;
  const [, phase, kind, id] = match;
  const source = {
    id: id!,
    project: address.searchParams.get('project') ?? undefined,
    revision: address.searchParams.get('revision') ?? undefined,
  };
  if (phase === 'plan') {
    if (kind === 'goals' || kind === 'objectives') return { phase, kind, ...source };
    return;
  }
  const family = architectureFamily.safeParse(kind);
  if (!family.success) return;
  if (family.data === 'standards')
    return {
      phase: 'architect',
      kind: family.data,
      document: address.searchParams.get('view') === 'document' ? true : undefined,
      definitionRevision: address.searchParams.get('definitionRevision') ?? undefined,
      ...source,
    };
  return { phase: 'architect', kind: family.data, ...source };
}

export function guideLink(kind: FileFamily, id: string, project: string, revision?: string) {
  const root = kind === 'goals' || kind === 'objectives' ? planFilesPath : architectFilesPath;
  const query = new URLSearchParams({ project });
  if (revision) query.set('revision', revision);
  return root + kind + '/' + encodeURIComponent(id) + '/?' + query;
}

/** Keep the selected captured definition when moving between a standard and its document. */
export function standardFileLink(
  id: string,
  project: string,
  revision: string | undefined,
  selection: { document?: true; definitionRevision?: string },
) {
  const base = guideLink('standards', id, project, revision);
  const query = new URLSearchParams();
  if (selection.document) query.set('view', 'document');
  if (selection.definitionRevision) query.set('definitionRevision', selection.definitionRevision);
  return query.size ? base + '&' + query : base;
}

const labels: Record<FileFamily, string> = {
  goals: 'Goals',
  objectives: 'Objectives',
  ...architectureFamilies,
};
export function guideType(kind: FileFamily, plural = false) {
  return plural ? labels[kind] : labels[kind].slice(0, -1);
}

/** Label a collection entry by its relative path without the file extension. */
export function guideRelativePath({ path, category }: Guide) {
  const filename = guideStem(path);
  return category ? `${category}/${filename}` : filename;
}

/** Recover the configured family root from the retained repository path. */
export function guideRoot(kind: FileFamily, entry?: Guide) {
  const relative = entry && (entry.category?.split('/').length ?? 0) + 1;
  const recorded =
    entry &&
    entry.path
      .split('/')
      .slice(0, -(relative || 1))
      .join('/');
  const prefix = kind === 'goals' || kind === 'objectives' ? '.arc/' : '.arc/architecture/';
  return recorded || prefix + kind;
}

/** Present the file name while links retain the guide's stable record ID. */
export function guideName({ path, name }: Guide) {
  const basename = guideStem(path);
  if (/^[a-f0-9]{64}$/.test(basename)) return name ?? 'Untitled guide';
  return basename || name || 'Untitled guide';
}

function guideStem(path: string) {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.(?:md|yaml)$/, '');
}
