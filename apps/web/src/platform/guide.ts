import type { ComponentType, ReactNode } from 'react';
import type { Guide } from '../../../../packages/planner/src/guide-data.js';
import type { FileFormat, Operation } from '../../../../packages/ui/src/index.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';
import { executionRoute } from './execution-route.js';
export type {
  Guide,
  GuideCollection,
  GuideDifference,
  GuideFile,
  GuideHistory,
  GuideRevision,
} from '../../../../packages/planner/src/guide-data.js';

type FileDraft = { id: string; revision: string; content: string };
export type FileEditorProps = { entry: Guide; content: string; write(content: string): void };

export interface FileView {
  resource: string;
  format: FileFormat;
  editor?: ComponentType<FileEditorProps>;
  guideMetadata?: boolean;
  editable?(entry: Guide): boolean;
  submission?(binding: WebCommands, draft: FileDraft): (() => Promise<void>) | undefined;
  returnToRun?: boolean;
}

export interface FileFamily {
  id: string;
  label: string;
  root: string;
  definition: FileView;
  document?: FileView;
  actions?: ReactNode;
}

export interface FileWorkspaceOptions {
  run: { path: string; label: { title: string } };
  command: Operation;
  families: readonly [FileFamily, ...FileFamily[]];
}

export type FileRoute = {
  id: string;
  project?: string;
  execution?: string;
  revision?: string;
  definitionRevision?: string;
  workspace: FileWorkspaceOptions;
  family: FileFamily;
  document: boolean;
  view: FileView;
};

export function fileWorkspacePath(run: Pick<FileWorkspaceOptions['run'], 'path'>) {
  return run.path + 'files/';
}

/** Resolve a registered file family and its optional linked view. */
export function fileRoute(workspace: FileWorkspaceOptions, path: string): FileRoute | undefined {
  const address = new URL(path, 'https://arcnexus.invalid');
  const prefix = fileWorkspacePath(workspace.run);
  if (!address.pathname.startsWith(prefix)) return;
  const match = /^([a-z-]+)\/([a-z0-9][a-z0-9-]*)\/?$/.exec(address.pathname.slice(prefix.length));
  const family = match && workspace.families.find(({ id }) => id === match[1]);
  if (!match || !family) return;
  const query = address.searchParams;
  const document = !!family.document && query.get('view') === 'document';
  return {
    id: match[2]!,
    project: query.get('project') ?? undefined,
    execution: query.get('execution') ?? undefined,
    revision: query.get('revision') ?? undefined,
    definitionRevision: family.document
      ? (query.get('definitionRevision') ?? undefined)
      : undefined,
    workspace,
    family,
    document,
    view: document ? family.document! : family.definition,
  };
}

/** Keep all returns from a captured file on the execution that linked to it. */
export function fileParentLink(route: FileRoute) {
  return executionRoute(route.workspace.run.path, route.project, route.execution);
}

export function guideLink(
  run: FileWorkspaceOptions['run'],
  family: string,
  id: string,
  project: string,
  revision?: string,
  selection?: { document?: boolean; definitionRevision?: string; execution?: string },
) {
  const query = new URLSearchParams({ project });
  if (revision) query.set('revision', revision);
  if (selection?.execution) query.set('execution', selection.execution);
  if (selection?.document) query.set('view', 'document');
  if (selection?.definitionRevision) query.set('definitionRevision', selection.definitionRevision);
  return fileWorkspacePath(run) + family + '/' + encodeURIComponent(id) + '/?' + query;
}

export function guideTopics(entries: readonly Guide[] = []) {
  return [...new Set(entries.flatMap(({ topics }) => topics ?? []))].sort();
}

/** Label a collection entry by its relative path without the file extension. */
export function guideRelativePath({ path, category }: Guide) {
  const filename = guideStem(path);
  return category ? `${category}/${filename}` : filename;
}

/** Recover the configured family root from the retained repository path. */
export function guideRoot(family: FileFamily, entry?: Guide) {
  const depth = entry && (entry.category?.split('/').length ?? 0) + 1;
  return (
    (entry &&
      entry.path
        .split('/')
        .slice(0, -(depth || 1))
        .join('/')) ||
    family.root
  );
}

/** Present the file name while links retain the guide's stable record ID. */
export function guideName({ path, name }: Guide) {
  const basename = guideStem(path);
  if (/^[a-f0-9]{64}$/.test(basename)) return name ?? 'Untitled guide';
  return basename || name || 'Untitled guide';
}

function guideStem(path: string) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const extension = name.lastIndexOf('.');
  return extension > 0 ? name.slice(0, extension) : name;
}
