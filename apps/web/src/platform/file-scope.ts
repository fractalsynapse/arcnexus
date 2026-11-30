import { createContext, createElement as h, useContext, useEffect, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import { capturedVersion, useFileRevisions } from './file-revisions.js';
import { fileRoute, type FileWorkspaceOptions, type GuideFile } from './guide.js';
import { usePlatformSession, type Project } from './session.js';
import { useBrowserPlatform } from './browser-platform.js';
import { useResource } from './resource.js';
import { draftContent, type GuideFields } from './goal-content.js';

const fileScope = createContext<ReturnType<typeof useFileState> | undefined>(undefined);

/** Keep the file's capture, selected revision and unsaved draft shared across its panels. */
export function FileScope({
  children,
  workspace,
}: PropsWithChildren<{ workspace: FileWorkspaceOptions }>) {
  const file = useFileState(workspace);
  return h(fileScope.Provider, { value: file }, children);
}

export function useFileScope() {
  const file = useContext(fileScope);
  if (!file) throw new Error('File display requires its workspace scope');
  return file;
}

function useFileState(workspace: FileWorkspaceOptions) {
  const source = useFileCapture(workspace);
  const { base, pinned, project, route, document, definitionRevision, revisions, revisionPending } =
    source;
  const initial = (!document && definitionRevision) || revisions.initial;
  const state = useFileDraft(
    JSON.stringify([base, pinned, project?.revision, definitionRevision]),
    initial,
  );
  const selected = useFileDetail(base, revisions, state.version);
  const content = selected.detail.value?.content;
  return {
    ...source,
    ...state,
    ...selected,
    canEdit:
      !!route?.view.submission &&
      !revisionPending &&
      !state.version &&
      selected.revision === project?.revision &&
      (!route?.view.editable ||
        (!!selected.detail.value && route.view.editable(selected.detail.value.entry))),
    draft:
      content === undefined
        ? undefined
        : route?.view.format !== 'markdown'
          ? (state.body ?? content)
          : draftContent(content, state.body, state.fields),
  };
}

/** Resolve the route's pinned source before loading a file or its revisions. */
function useFileCapture(workspace: FileWorkspaceOptions) {
  const { path } = useWorkspaceRoute();
  const route = fileRoute(workspace, path);
  const { project, revisionPending } = useLinkedProject(path, route?.project);
  const address = fileAddress(route, project);
  const pinned = route?.revision ?? project?.revision;
  const document = route?.document ?? false;
  const definitionRevision = route?.definitionRevision;
  const revisions = useFileRevisions(
    address.base,
    pinned,
    project?.revision,
    document ? definitionRevision : undefined,
  );
  return {
    route,
    project,
    revisionPending,
    ...address,
    pinned,
    document,
    definitionRevision,
    revisions,
  };
}

function useFileDetail(
  base: string | undefined,
  revisions: ReturnType<typeof useFileRevisions>,
  version: string,
) {
  const { revision, fileRevision, definitionRevision } = revisions.address(version);
  const query = new URLSearchParams({ revision: revision ?? '' });
  if (definitionRevision) query.set('definitionRevision', definitionRevision);
  if (fileRevision && version && version !== capturedVersion)
    query.set('fileRevision', fileRevision);
  const detail = useResource<GuideFile>(base && base + '?' + query);
  return {
    revision,
    fileRevision,
    linkedDefinitionRevision: definitionRevision,
    query: query.toString(),
    detail,
  };
}

/** Reopen a pinned file in its verified catalog project before reading or editing it. */
function useLinkedProject(path: string, id?: string) {
  const { gateway, session } = useBrowserPlatform();
  const { project, revisionPending } = usePlatformSession();
  useEffect(() => {
    const initial = session.getSnapshot().project?.id;
    if (!id || initial === id) return;
    const controller = new AbortController();
    void gateway
      .read<Project>('/projects/' + encodeURIComponent(id), { signal: controller.signal })
      .then(
        (record) => {
          if (
            !controller.signal.aborted &&
            initial === session.getSnapshot().project?.id &&
            record.id === id
          )
            session.select(record);
        },
        () => {},
      );
    return () => controller.abort();
  }, [gateway, session, path, id]);
  return { project: id && id !== project?.id ? undefined : project, revisionPending };
}

function useFileDraft(identity: string, initial: string) {
  const fresh = (version = initial) => ({
    identity,
    version,
    editing: false,
    body: undefined as string | undefined,
    fields: {} as GuideFields,
  });
  const [draft, setDraft] = useState(() => fresh());
  const current = draft.identity === identity ? draft : fresh();
  return {
    version: current.version,
    editing: current.editing,
    body: current.body,
    fields: current.fields,
    select: (version: string) => setDraft(fresh(version)),
    edit: (editing: boolean) => setDraft({ ...current, editing }),
    write: (body: string) => setDraft({ ...current, identity, body }),
    setFields: (fields: GuideFields) =>
      setDraft({ ...current, fields: { ...current.fields, ...fields } }),
  };
}

function fileAddress(
  route: ReturnType<typeof fileRoute>,
  project: ReturnType<typeof usePlatformSession>['project'],
) {
  if (!route || !project) return {};
  const { resource } = route.view;
  const collection = '/projects/' + encodeURIComponent(project.id) + '/' + resource;
  const base = collection + '/' + encodeURIComponent(route.id);
  return { collection, base };
}
