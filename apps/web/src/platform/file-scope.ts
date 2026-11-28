import { createContext, createElement as h, useContext, useEffect, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import { capturedVersion, useFileRevisions } from './file-revisions.js';
import { fileRoute, type GuideFile } from './guide.js';
import { usePlatformSession, type Project } from './session.js';
import { useBrowserPlatform } from './browser-platform.js';
import { useResource } from './resource.js';
import { draftContent, type GuideFields } from './goal-content.js';

const fileScope = createContext<ReturnType<typeof useFileState> | undefined>(undefined);

/** Keep the file's capture, selected revision and unsaved draft shared across its panels. */
export function FileScope({ children }: PropsWithChildren) {
  const file = useFileState();
  return h(fileScope.Provider, { value: file }, children);
}

export function useFileScope() {
  const file = useContext(fileScope);
  if (!file) throw new Error('File display requires its workspace scope');
  return file;
}

function useFileState() {
  const { path } = useWorkspaceRoute();
  const route = fileRoute(path);
  const { project, revisionPending } = useLinkedProject(path, route?.project);
  const { collection, base } = fileAddress(route, project);
  const pinned = route?.revision ?? project?.revision;
  const revisions = useFileRevisions(base, pinned, project?.revision);
  const state = useFileDraft(JSON.stringify([base, pinned, project?.revision]), revisions.initial);
  const { revision, fileRevision, query, detail } = useFileDetail(base, revisions, state.version);
  return {
    ...state,
    project,
    route,
    revision,
    fileRevision,
    pinned,
    canEdit: !revisionPending && !state.version && revision === project?.revision,
    revisionPending,
    base,
    collection,
    query: query.toString(),
    revisions,
    detail,
    draft:
      detail.value &&
      (route?.phase === 'architect'
        ? (state.body ?? detail.value.content)
        : draftContent(detail.value.content, state.body, state.fields)),
  };
}

function useFileDetail(
  base: string | undefined,
  revisions: ReturnType<typeof useFileRevisions>,
  version: string,
) {
  const { revision, fileRevision } = revisions.address(version);
  const query = new URLSearchParams({ revision: revision ?? '' });
  if (fileRevision && version && version !== capturedVersion)
    query.set('fileRevision', fileRevision);
  const detail = useResource<GuideFile>(base && base + '?' + query);
  return { revision, fileRevision, query, detail };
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
  const collection =
    project && route ? '/projects/' + encodeURIComponent(project.id) + '/' + route.kind : undefined;
  const base = collection && route ? collection + '/' + encodeURIComponent(route.id) : undefined;
  return { collection, base };
}
